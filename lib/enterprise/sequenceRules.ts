// Multi-shot sequences: Studio clips joined into one longer edit (build order step 4, "multi-shot
// sequences and longer edits"). The ffmpeg command is built here so it can be tested. Pure.
//
// No imports from "@/…" here — the node:test suite loads this file directly.

export const MIN_CLIPS = 2;
export const MAX_CLIPS = 20;
export const MAX_SEQUENCE_SECONDS = 300;
export const FADE_SECONDS = 0.25;

export type Transition = "cut" | "fade";

export interface ClipInfo {
  width: number;
  height: number;
  duration: number;
  hasAudio: boolean;
  /** Frames a second; unknown counts as 30. */
  fps?: number | null;
}

/** "30000/1001" as ffprobe writes it → 29.97; null when it says nothing usable. */
export function parseFps(rate: string | null | undefined): number | null {
  const [a, b] = String(rate ?? "").split("/").map(Number);
  const fps = b === undefined ? a : a / b;
  return Number.isFinite(fps) && fps >= 1 && fps <= 240 ? Math.round(fps * 1000) / 1000 : null;
}

/** The joined video's frames a second: the smoothest clip's, so no clip loses frames (24 to 60). */
export function joinFps(clips: readonly ClipInfo[]): number {
  return Math.min(60, Math.max(24, ...clips.map((c) => c.fps ?? 30)));
}

export type SequenceRequest = { ok: true; versionIds: string[]; transition: Transition } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** { version_ids (in order, a clip may repeat), transition? }. */
export function cleanSequence(input: unknown): SequenceRequest {
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const ids = Array.isArray(body.version_ids) ? body.version_ids : [];
  if (ids.length < MIN_CLIPS) return { ok: false, error: "Choose at least two clips." };
  if (ids.length > MAX_CLIPS) return { ok: false, error: `Join up to ${MAX_CLIPS} clips at a time.` };
  if (ids.some((id) => typeof id !== "string" || !UUID.test(id))) return { ok: false, error: "One of the clips isn't valid." };
  return { ok: true, versionIds: ids as string[], transition: body.transition === "fade" ? "fade" : "cut" };
}

const even = (n: number) => Math.max(2, Math.floor(n / 2) * 2);

/** The edit's frame: the first shot's size, at most 1920 on the long side, even numbers for H.264. */
export function targetSize(first: { width: number; height: number }): { width: number; height: number } {
  const scale = Math.min(1, 1920 / Math.max(first.width, first.height));
  return { width: even(first.width * scale), height: even(first.height * scale) };
}

/** The ffmpeg arguments that join `paths` (probed as `clips`) into `output`. Shots without sound get silence. */
export function sequenceArgs(paths: readonly string[], clips: readonly ClipInfo[], transition: Transition, output: string): string[] {
  if (paths.length !== clips.length || clips.length < MIN_CLIPS) throw new Error("Every shot needs its file and its facts.");
  const total = clips.reduce((sum, c) => sum + c.duration, 0);
  if (total > MAX_SEQUENCE_SECONDS) throw new Error(`The joined video would be ${Math.round(total)} seconds. Keep it to ${MAX_SEQUENCE_SECONDS}: remove a clip and join again.`);
  const { width, height } = targetSize(clips[0]);
  const fps = joinFps(clips);
  const silent = clips.filter((c) => !c.hasAudio).length;
  const silenceInput = clips.length;

  const args: string[] = ["-y", "-hide_banner", "-loglevel", "error"];
  for (const path of paths) args.push("-i", path);
  if (silent) args.push("-f", "lavfi", "-t", String(Math.ceil(total) + 1), "-i", "anullsrc=r=48000:cl=stereo");

  const filters: string[] = [];
  if (silent) filters.push(`[${silenceInput}:a]asplit=${silent}${Array.from({ length: silent }, (_, i) => `[s${i}]`).join("")}`);
  let silenceUsed = 0;
  clips.forEach((clip, i) => {
    const d = clip.duration.toFixed(3);
    const fadeOut = Math.max(0, clip.duration - FADE_SECONDS).toFixed(3);
    const videoFade = transition === "fade" ? `,fade=t=in:st=0:d=${FADE_SECONDS},fade=t=out:st=${fadeOut}:d=${FADE_SECONDS}` : "";
    const audioFade = transition === "fade" ? `,afade=t=in:st=0:d=${FADE_SECONDS},afade=t=out:st=${fadeOut}:d=${FADE_SECONDS}` : "";
    filters.push(
      `[${i}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p,trim=0:${d},setpts=PTS-STARTPTS,fps=${fps}${videoFade}[v${i}]`,
    );
    // A label is followed straight by the first filter: "[s0]atrim=…", never "[s0],atrim=…".
    const source = clip.hasAudio ? `[${i}:a]aresample=48000,aformat=channel_layouts=stereo,apad,` : `[s${silenceUsed++}]`;
    filters.push(`${source}atrim=0:${d},asetpts=PTS-STARTPTS${audioFade}[a${i}]`);
  });
  filters.push(`${clips.map((_, i) => `[v${i}][a${i}]`).join("")}concat=n=${clips.length}:v=1:a=1[v][a]`);

  args.push(
    "-filter_complex",
    filters.join(";"),
    "-map",
    "[v]",
    "-map",
    "[a]",
    // Said here too: without it ffmpeg falls back to 25 after the trims, and drops every sixth frame.
    "-r",
    String(fps),
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "20",
    "-c:a",
    "aac",
    "-b:a",
    "160k",
    "-movflags",
    "+faststart",
    output,
  );
  return args;
}
