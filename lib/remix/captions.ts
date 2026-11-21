import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fal } from "@fal-ai/client";
import { logFalUsage } from "@/lib/ai/genUsage";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { getActionCost, refundCreditReservation, reserveCredits, settleCreditReservation } from "@/lib/credits";
import { ProjectError, assertUuid } from "@/lib/remix/projects";
import { REMIX_OUTPUTS_BUCKET } from "@/lib/remix/outputStorage";
import { storageFileUrl } from "@/lib/remix/storageUrls";
import { resolveFfmpegPath } from "@/lib/remix/ffmpeg";
import { probeDurationSeconds, probeVideoSize } from "@/lib/remix/videoFrames";
import { releaseStorageLock, takeStorageLock } from "@/lib/remix/storageLock";
import { addToolVersion } from "@/lib/remix/toolVersions";
import {
  CAPTIONS_ACTION_KEY,
  CAPTIONS_MODEL,
  CAPTIONS_FILES_ONLY_NOTE,
  CAPTIONS_NOTE,
  CAPTION_FILES,
  CAPTION_FONTS,
  MAX_CAPTION_VIDEO_SECONDS,
  buildWhisperInput,
  canBurnCaptions,
  captionFolder,
  captionOptionsSchema,
  groupIntoCues,
  parseWhisperWords,
  toAss,
  toSrt,
  toVtt,
  type CaptionFile,
} from "@/lib/remix/captionRules";

const MAX_SOURCE_BYTES = 200 * 1024 * 1024;
const FFMPEG_TIMEOUT_MS = 240_000;
/** Bundled fonts (free licenses: lib/remix/fonts/LICENSE_LIBERATION.txt, LICENSE_DEJAVU.txt). */
const FONTS_DIR = join(process.cwd(), "lib", "remix", "fonts");

export type CaptionDownload = { file: CaptionFile; url: string };

let configured = false;
function ensureConfigured() {
  if (!configured) {
    fal.config({ credentials: process.env.FAL_AI_KEY! });
    configured = true;
  }
}

async function ownedVideoVersion(userId: string, projectId: string, versionId: string) {
  const { data, error } = await supabaseAdmin
    .from("remix_versions")
    .select("id, project_id, owner_id, media_type, output_path")
    .eq("id", assertUuid(versionId, "version id"))
    .eq("project_id", assertUuid(projectId, "project id"))
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || data.owner_id !== userId) throw new ProjectError(404, "Version not found.");
  if (data.media_type !== "video") throw new ProjectError(422, "Captions are made for video results.");
  return data;
}

async function storedCaptions(ownerId: string, versionId: string): Promise<CaptionDownload[]> {
  const folder = captionFolder(ownerId, versionId);
  const { data, error } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).list(folder);
  if (error) throw new Error(error.message);
  const out: CaptionDownload[] = [];
  for (const file of CAPTION_FILES) {
    if (!(data || []).some((f) => f.name === file)) continue;
    const url = await storageFileUrl(REMIX_OUTPUTS_BUCKET, `${folder}/${file}`);
    if (url) out.push({ file, url });
  }
  return out;
}

/** Caption files already made for a video result, and the price (0 until the superadmin sets one). */
export async function listCaptions(userId: string, projectId: string, versionId: string) {
  const v = await ownedVideoVersion(userId, projectId, versionId);
  return { files: await storedCaptions(v.owner_id, v.id), credits: await getActionCost(CAPTIONS_ACTION_KEY), note: CAPTIONS_NOTE };
}

const busyUsers = new Set<string>();

/**
 * Transcribes a video result's speech into captions (SRT + VTT), and with
 * \`burn\` also a copy of the video with the captions drawn on it. Making them
 * again replaces the files (e.g. after picking the language).
 */
export async function createCaptions(userId: string, projectId: string, versionId: string, raw: unknown) {
  const parsed = captionOptionsSchema.safeParse(raw ?? {});
  if (!parsed.success) throw new ProjectError(400, "Choose a valid language.");
  if (busyUsers.has(userId)) throw new ProjectError(429, "Captions are already being made. Try again when they finish.");
  busyUsers.add(userId);
  try {
    const v = await ownedVideoVersion(userId, projectId, versionId);
    const folder = captionFolder(v.owner_id, v.id);
    if (!(await takeStorageLock(REMIX_OUTPUTS_BUCKET, folder, ".lock"))) {
      throw new ProjectError(409, "Captions for this video are already being made. They will appear here when ready.");
    }
    try {
      return await makeCaptions(userId, v, folder, parsed.data);
    } finally {
      await releaseStorageLock(REMIX_OUTPUTS_BUCKET, folder, ".lock");
    }
  } finally {
    busyUsers.delete(userId);
  }
}

async function makeCaptions(
  userId: string,
  v: Awaited<ReturnType<typeof ownedVideoVersion>>,
  folder: string,
  options: { burn: boolean; language: string },
) {
  const { data: blob, error: downloadError } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).download(v.output_path);
  if (downloadError || !blob) throw new ProjectError(410, "This result's file is no longer available.");
  if (blob.size > MAX_SOURCE_BYTES) throw new ProjectError(413, "This video is too large to caption.");
  const video = Buffer.from(await blob.arrayBuffer());
  const seconds = await probeDurationSeconds(video).catch(() => null);
  if (!seconds || seconds > MAX_CAPTION_VIDEO_SECONDS) throw new ProjectError(422, `Videos up to ${MAX_CAPTION_VIDEO_SECONDS / 60} minutes can be captioned.`);

  const cost = await getActionCost(CAPTIONS_ACTION_KEY);
  const reservation = await reserveCredits(userId, CAPTIONS_ACTION_KEY, cost, "Remix captions");
  if (!reservation.success) throw new ProjectError(402, reservation.error);

  let burned = false;
  try {
    const sourceUrl = await storageFileUrl(REMIX_OUTPUTS_BUCKET, v.output_path);
    if (!sourceUrl) throw new Error("Source link failed.");
    ensureConfigured();
    const res = await fal.subscribe(CAPTIONS_MODEL, { input: buildWhisperInput(sourceUrl, options as never) as never, logs: false });
    const cues = groupIntoCues(parseWhisperWords(res.data));
    if (cues.length === 0) throw new ProjectError(422, "No speech was found in this video, so there is nothing to caption.");

    const files: Array<[CaptionFile, Buffer, string]> = [
      ["captions.srt", Buffer.from(toSrt(cues), "utf8"), "text/plain"],
      ["captions.vtt", Buffer.from(toVtt(cues), "utf8"), "text/vtt"],
    ];
    // Words no bundled font can draw (Hindi, Japanese, Korean, Chinese) would come out as empty boxes:
    // the files are made, the drawn copy is not (and the creator is told).
    burned = options.burn && canBurnCaptions(cues);
    if (burned) files.push(["captioned.mp4", await burnCaptions(video, toAss(cues, await probeVideoSize(video))), "video/mp4"]);
    for (const [file, bytes, contentType] of files) {
      const { error } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).upload(`${folder}/${file}`, bytes, { contentType, upsert: true });
      if (error) throw new Error(`Caption upload failed: ${error.message}`);
    }
  } catch (error) {
    await refundCreditReservation(reservation.reservationId, "remix captions failed");
    if (error instanceof ProjectError) throw error;
    console.error("[remix/captions] failed", { message: error instanceof Error ? error.message : String(error) });
    throw new ProjectError(502, `Captioning failed.${reservation.reservationId ? " Your credits were refunded." : ""}`);
  }

  await settleCreditReservation(reservation.reservationId);
  void logFalUsage(CAPTIONS_MODEL, { user_id: userId, feature: CAPTIONS_ACTION_KEY, duration_seconds: seconds });
  const stored = await storedCaptions(v.owner_id, v.id);
  // The burned-in copy becomes a version under this one (toolVersions.ts).
  // A drawn copy from an earlier run is not this run's: only a copy made now becomes a version.
  const drawn = burned ? stored.find((f) => f.file === "captioned.mp4") : undefined;
  const version_id = drawn ? await addToolVersion({ ownerId: v.owner_id, sourceVersionId: v.id, url: drawn.url, mediaType: "video", label: "With captions" }) : null;
  const files = burned || !options.burn ? stored : stored.filter((f) => f.file !== "captioned.mp4");
  return { files, version_id, charged: reservation.reservationId ? cost : 0, note: options.burn && !burned ? CAPTIONS_FILES_ONLY_NOTE : CAPTIONS_NOTE };
}

/**
 * Draws the captions onto a copy of the video (libass, bundled fonts). Runs in a
 * private temp folder with relative paths, so no drive letters or user text
 * ever reach the filter string; the audio is copied unchanged.
 */
async function burnCaptions(video: Buffer, ass: string): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), "kz-captions-"));
  try {
    await writeFile(join(dir, "input.mp4"), video);
    await writeFile(join(dir, "captions.ass"), ass, "utf8");
    await mkdir(join(dir, "fonts"));
    for (const font of CAPTION_FONTS) await copyFile(join(FONTS_DIR, font.file), join(dir, "fonts", font.file));
    await new Promise<void>((resolve, reject) => {
      execFile(
        resolveFfmpegPath(),
        [
          "-y", "-hide_banner", "-loglevel", "error",
          "-i", "input.mp4",
          "-vf", "subtitles=captions.ass:fontsdir=fonts",
          "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
          "-c:a", "copy", "-movflags", "+faststart",
          "captioned.mp4",
        ],
        { cwd: dir, timeout: FFMPEG_TIMEOUT_MS, windowsHide: true, maxBuffer: 10 * 1024 * 1024 },
        (error, _stdout, stderr) => (error ? reject(new Error(`ffmpeg failed: ${String(stderr || error.message).slice(0, 300)}`)) : resolve()),
      );
    });
    return await readFile(join(dir, "captioned.mp4"));
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
