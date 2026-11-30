// Join a Studio project's shots into one longer edit (multi-shot sequences). The result is a new
// version of the project, so it shows in the Studio with the rest.

import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { ffprobe } from "@/lib/agency/probe";
import { resolveFfmpegPath } from "@/lib/remix/ffmpeg";
import { REMIX_OUTPUTS_BUCKET, storeRemixOutputBuffer } from "@/lib/remix/outputStorage";
import { ProjectError } from "@/lib/remix/projects";
import { sequenceArgs, type ClipInfo, type Transition } from "@/lib/enterprise/sequenceRules";

const RENDER_TIMEOUT_MS = 12 * 60_000;

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(resolveFfmpegPath(), args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), RENDER_TIMEOUT_MS);
    child.stderr.on("data", (chunk) => {
      stderr = (stderr + String(chunk)).slice(-2000);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg failed: ${stderr.slice(-400) || `exit ${code}`}`));
    });
  });
}

/** Check the shots before rendering: the project and every shot belong to this account, all video. */
export async function checkSequence(ownerId: string, projectId: string, versionIds: string[]) {
  const { data: project } = await supabaseAdmin.from("remix_projects").select("id, owner_id").eq("id", projectId).maybeSingle();
  if (!project || project.owner_id !== ownerId) throw new ProjectError(404, "Project not found.");
  const unique = Array.from(new Set(versionIds));
  const { data: versions } = await supabaseAdmin.from("remix_versions").select("id, owner_id, media_type, output_path").in("id", unique);
  const byId = new Map(((versions ?? []) as Array<{ id: string; owner_id: string; media_type: string; output_path: string }>).map((v) => [v.id, v]));
  for (const id of unique) {
    const v = byId.get(id);
    if (!v || v.owner_id !== ownerId) throw new ProjectError(404, "One of the shots isn't in this account.");
    if (v.media_type !== "video") throw new ProjectError(400, "Only video shots can be joined.");
  }
  return versionIds.map((id) => byId.get(id)!);
}

/** Render the edit and store it as a new version of the project. Returns the new version's id. */
export async function renderSequence(
  ownerId: string,
  projectId: string,
  shots: Array<{ id: string; output_path: string }>,
  transition: Transition,
): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "kz-seq-"));
  try {
    const paths: string[] = [];
    const clips: ClipInfo[] = [];
    for (const [index, shot] of shots.entries()) {
      const { data, error } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).download(shot.output_path);
      if (error || !data) throw new Error(`Shot ${index + 1} couldn't be read.`);
      const path = join(dir, `shot-${index}.mp4`);
      await writeFile(path, Buffer.from(await data.arrayBuffer()));
      const probe = await ffprobe(path);
      const video = (probe.streams ?? []).find((s) => s.codec_type === "video");
      const duration = Number(probe.format?.duration ?? 0);
      if (!video || !duration) throw new Error(`Shot ${index + 1} isn't a playable video.`);
      paths.push(path);
      clips.push({
        width: Number((video as { width?: number }).width ?? 1080),
        height: Number((video as { height?: number }).height ?? 1920),
        duration,
        hasAudio: (probe.streams ?? []).some((s) => s.codec_type === "audio"),
      });
    }
    const output = join(dir, "sequence.mp4");
    await runFfmpeg(sequenceArgs(paths, clips, transition, output));
    const stored = await storeRemixOutputBuffer(ownerId, await readFile(output), "video", "video/mp4");
    const { data: version, error } = await supabaseAdmin
      .from("remix_versions")
      .insert({
        project_id: projectId,
        owner_id: ownerId,
        parent_version_id: shots[shots.length - 1].id,
        media_type: "video",
        output_path: stored.path,
        label: `Joined video (${shots.length} clips)`,
      })
      .select("id")
      .single();
    if (error || !version) throw new Error(error?.message ?? "The edit couldn't be saved.");
    await supabaseAdmin.from("remix_projects").update({ updated_at: new Date().toISOString() }).eq("id", projectId);
    return version.id as string;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
