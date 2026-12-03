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
import { storageFileUrl } from "@/lib/remix/storageUrls";
import { parseFps, sequenceArgs, type ClipInfo, type Transition } from "@/lib/enterprise/sequenceRules";
import { joinStep, secondsWritten, setJoinStep, type JoinStep } from "@/lib/enterprise/joinProgress";

const RENDER_TIMEOUT_MS = 12 * 60_000;

function runFfmpeg(args: string[], onSeconds: (seconds: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(resolveFfmpegPath(), ["-progress", "pipe:1", "-nostats", ...args], { stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => {
      const seconds = secondsWritten(String(chunk));
      if (seconds !== null) onSeconds(seconds);
    });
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
    if (!v || v.owner_id !== ownerId) throw new ProjectError(404, "One of the clips isn't in this account.");
    if (v.media_type !== "video") throw new ProjectError(400, "Only videos can be joined.");
  }
  return versionIds.map((id) => byId.get(id)!);
}

export type JoinStatus =
  | { status: "working"; step: JoinStep | null }
  | { status: "ready"; version: { id: string; label: string | null; preview_url: string | null } }
  | { status: "failed"; error: string };

/** How the join with this id is doing: its video when it exists, why it failed, or how far it is. */
export async function joinStatus(ownerId: string, projectId: string, joinId: string): Promise<JoinStatus> {
  const { data: version, error } = await supabaseAdmin
    .from("remix_versions")
    .select("id, label, output_path")
    .eq("id", joinId)
    .eq("project_id", projectId)
    .eq("owner_id", ownerId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (version) {
    return { status: "ready", version: { id: version.id, label: version.label, preview_url: await storageFileUrl(REMIX_OUTPUTS_BUCKET, version.output_path) } };
  }
  const { data: failed } = await supabaseAdmin
    .from("notifications")
    .select("body")
    .eq("user_id", ownerId)
    .contains("metadata", { join_id: joinId })
    .limit(1);
  if (failed?.length) return { status: "failed", error: failed[0].body || "The clips couldn't be joined." };
  return { status: "working", step: joinStep(joinId) };
}

/** Render the edit and store it as a new version of the project, with the id the page is waiting for. */
export async function renderSequence(
  ownerId: string,
  projectId: string,
  shots: Array<{ id: string; output_path: string }>,
  transition: Transition,
  joinId: string,
): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "kz-seq-"));
  try {
    const paths: string[] = [];
    const clips: ClipInfo[] = [];
    for (const [index, shot] of shots.entries()) {
      setJoinStep(joinId, { stage: "opening", done: index, total: shots.length });
      const { data, error } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).download(shot.output_path);
      if (error || !data) throw new Error(`Clip ${index + 1} couldn't be opened.`);
      const path = join(dir, `shot-${index}.mp4`);
      await writeFile(path, Buffer.from(await data.arrayBuffer()));
      const probe = await ffprobe(path);
      const video = (probe.streams ?? []).find((s) => s.codec_type === "video");
      const duration = Number(probe.format?.duration ?? 0);
      if (!video || !duration) throw new Error(`Clip ${index + 1} isn't a playable video.`);
      paths.push(path);
      clips.push({
        width: Number((video as { width?: number }).width ?? 1080),
        height: Number((video as { height?: number }).height ?? 1920),
        duration,
        hasAudio: (probe.streams ?? []).some((s) => s.codec_type === "audio"),
        fps: parseFps(video.r_frame_rate),
      });
    }
    const output = join(dir, "sequence.mp4");
    const total = clips.reduce((sum, c) => sum + c.duration, 0);
    const args = sequenceArgs(paths, clips, transition, output);
    setJoinStep(joinId, { stage: "joining", done: 0, total });
    await runFfmpeg(args, (seconds) => setJoinStep(joinId, { stage: "joining", done: seconds, total }));
    setJoinStep(joinId, { stage: "saving", done: 0, total: 1 });
    const stored = await storeRemixOutputBuffer(ownerId, await readFile(output), "video", "video/mp4");
    const { data: version, error } = await supabaseAdmin
      .from("remix_versions")
      .insert({
        id: joinId,
        project_id: projectId,
        owner_id: ownerId,
        parent_version_id: shots[shots.length - 1].id,
        media_type: "video",
        output_path: stored.path,
        label: `Joined video (${shots.length} clips)`,
      })
      .select("id")
      .single();
    if (error || !version) throw new Error(error?.message ?? "The joined video couldn't be saved.");
    await supabaseAdmin.from("remix_projects").update({ updated_at: new Date().toISOString() }).eq("id", projectId);
    return version.id as string;
  } finally {
    setJoinStep(joinId, null);
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
