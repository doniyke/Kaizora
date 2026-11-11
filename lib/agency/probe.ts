// Look inside library files: dimensions, codecs, whether the end of the file
// decodes, whether an MP4 can stream, a perceptual hash for images — and the
// ffmpeg commands the audit agent repairs with.
//
// ffmpeg and ffprobe read straight from signed URLs (they use HTTP range
// requests), so probing a 4 GB video never downloads 4 GB. They reach those
// URLs through a loopback relay — see mediaRelay.ts for why.

import { spawn } from "node:child_process";
import sharp from "sharp";
import {
  ensureMediaTooling,
  MEDIA_TOOL_PATHS,
} from "@/app/api/decision-layer/utils/frame-extractor";
import { differenceHash, type ProbeFacts } from "@/lib/agency/auditRules";
import { parseEbur128Summary, type LoudnessMeasurement } from "@/lib/agency/deliveryFormat";
import type { LibraryModality } from "@/lib/agency/media";
import { isRemoteUrl, relayUrl } from "@/lib/agency/mediaRelay";
import {
  downloadBuffer,
  fetchRange,
  remoteSize,
  signedUrl,
  WORKER_URL_TTL_SECONDS,
} from "@/lib/agency/storage";

interface RunResult {
  code: number | null;
  /** Set when the tool was killed — by us on a timeout, or by a crash. */
  signal: NodeJS.Signals | null;
  stdout: Buffer;
  stderr: string;
  timedOut: boolean;
}

const MAX_STDERR = 64 * 1024;

/** "exited with 1", or "crashed (SIGSEGV)" when there is no exit code. */
function exitReason(result: RunResult): string {
  return result.code === null ? `crashed (${result.signal ?? "unknown signal"})` : `exited with ${result.code}`;
}

/** Runs ffmpeg/ffprobe, reading any storage URL through the loopback relay. */
async function run(
  command: string,
  args: string[],
  options: { timeoutMs: number; maxStdout?: number },
): Promise<RunResult> {
  const relayed = await Promise.all(
    args.map((arg) => (isRemoteUrl(arg) ? relayUrl(arg) : { url: arg, release: () => undefined })),
  );
  try {
    return await spawnTool(command, relayed.map((entry) => entry.url), options);
  } finally {
    for (const entry of relayed) entry.release();
  }
}

function spawnTool(
  command: string,
  args: string[],
  options: { timeoutMs: number; maxStdout?: number },
): Promise<RunResult> {
  const maxStdout = options.maxStdout ?? 64 * 1024 * 1024;
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    const out: Buffer[] = [];
    let outBytes = 0;
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, options.timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      outBytes += chunk.length;
      if (outBytes > maxStdout) {
        child.kill("SIGKILL");
        return;
      }
      out.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < MAX_STDERR) stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout: Buffer.concat(out), stderr: stderr.trim(), timedOut });
    });
  });
}

// ── ffprobe / ffmpeg ────────────────────────────────────────────────────────

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  pix_fmt?: string;
  width?: number;
  height?: number;
  duration?: string;
  bit_rate?: string;
  r_frame_rate?: string;
  sample_rate?: string;
  channels?: number;
  tags?: { rotate?: string };
  side_data_list?: Array<{ rotation?: number | string }>;
}

/** Phones store vertical video sideways with a rotation flag; players turn it upright. */
function displaySize(stream: FfprobeStream | undefined): { width: number | null; height: number | null } {
  const width = stream?.width ?? null;
  const height = stream?.height ?? null;
  const rotation = Number(
    stream?.side_data_list?.find((entry) => entry.rotation != null)?.rotation ?? stream?.tags?.rotate ?? 0,
  );
  const sideways = Math.abs(Math.round(rotation / 90)) % 2 === 1;
  return sideways ? { width: height, height: width } : { width, height };
}

interface FfprobeOutput {
  format?: { format_name?: string; duration?: string; bit_rate?: string; size?: string };
  streams?: FfprobeStream[];
}

export async function ffprobe(url: string): Promise<FfprobeOutput> {
  ensureMediaTooling();
  const result = await run(
    MEDIA_TOOL_PATHS.ffprobe,
    ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", url],
    { timeoutMs: 120_000 },
  );
  if (result.code !== 0) {
    throw new Error(result.stderr || `ffprobe ${exitReason(result)}`);
  }
  return JSON.parse(result.stdout.toString("utf8")) as FfprobeOutput;
}

/** Decode only the last few seconds: a cut-off file fails here even when its header looks fine. */
async function tailDecodes(url: string): Promise<boolean> {
  const result = await run(
    MEDIA_TOOL_PATHS.ffmpeg,
    ["-v", "error", "-sseof", "-3", "-i", url, "-f", "null", "-"],
    { timeoutMs: 180_000, maxStdout: 1024 },
  );
  return result.code === 0 && !result.timedOut && result.stderr === "";
}

const MP4_FAMILY = new Set(["mp4", "m4v", "mov", "m4a", "3gp"]);

/**
 * Walk the top-level MP4 boxes: if the index (moov) comes before the media
 * (mdat), playback can start before the whole file has downloaded.
 */
async function isFaststart(url: string, size: number): Promise<boolean | null> {
  let offset = 0;
  for (let i = 0; i < 16 && offset + 8 <= size; i += 1) {
    const header = await fetchRange(url, offset, Math.min(offset + 15, size - 1));
    if (header.length < 8) return null;
    const size32 = header.readUInt32BE(0);
    const type = header.toString("latin1", 4, 8);
    if (type === "moov") return true;
    if (type === "mdat") return false;

    let boxSize: number;
    if (size32 === 1) {
      if (header.length < 16) return null;
      boxSize = Number(header.readBigUInt64BE(8));
    } else if (size32 === 0) {
      return null; // box runs to end of file
    } else {
      boxSize = size32;
    }
    if (boxSize < 8) return null;
    offset += boxSize;
  }
  return null;
}

export interface MediaProbe {
  facts: ProbeFacts;
  mediaInfo: Record<string, unknown>;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  perceptualHash: string | null;
}

function numberOrNull(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/** Probe audio or video at a URL (signed storage URL, or any URL that honors Range). */
export async function probeMediaUrl(
  url: string,
  size: number,
  fileExt: string | null,
): Promise<MediaProbe> {
  let probe: FfprobeOutput;
  try {
    probe = await ffprobe(url);
  } catch (error) {
    return {
      facts: { fetched: true, parsed: false, error: (error as Error).message.slice(0, 500) },
      mediaInfo: {},
      width: null,
      height: null,
      durationSeconds: null,
      perceptualHash: null,
    };
  }

  const streams = probe.streams ?? [];
  const video = streams.find((stream) => stream.codec_type === "video" && stream.codec_name !== "mjpeg" && stream.codec_name !== "png");
  const audio = streams.find((stream) => stream.codec_type === "audio");
  const durationSeconds = numberOrNull(probe.format?.duration) ?? numberOrNull(video?.duration) ?? numberOrNull(audio?.duration);
  const shown = displaySize(video);

  const [tail, faststart] = await Promise.all([
    durationSeconds ? tailDecodes(url).catch(() => null) : Promise.resolve(null),
    fileExt && MP4_FAMILY.has(fileExt) ? isFaststart(url, size).catch(() => null) : Promise.resolve(null),
  ]);

  return {
    facts: {
      fetched: true,
      parsed: true,
      container: probe.format?.format_name ?? null,
      videoCodec: video?.codec_name ?? null,
      audioCodec: audio?.codec_name ?? null,
      pixelFormat: video?.pix_fmt ?? null,
      width: shown.width,
      height: shown.height,
      durationSeconds,
      hasVideoStream: Boolean(video),
      hasAudioStream: Boolean(audio),
      tailDecodes: tail,
      faststart,
    },
    mediaInfo: {
      container: probe.format?.format_name ?? null,
      bit_rate: numberOrNull(probe.format?.bit_rate),
      video_codec: video?.codec_name ?? null,
      pixel_format: video?.pix_fmt ?? null,
      frame_rate: video?.r_frame_rate ?? null,
      audio_codec: audio?.codec_name ?? null,
      sample_rate: numberOrNull(audio?.sample_rate),
      channels: audio?.channels ?? null,
      faststart,
    },
    width: shown.width,
    height: shown.height,
    durationSeconds,
    perceptualHash: null,
  };
}

/** Images up to this size are read whole; larger ones are flagged rather than risk the worker's memory. */
export const MAX_IMAGE_BYTES = 200 * 1024 * 1024;

function endMarkerPresent(buffer: Buffer, format: string | undefined): boolean | null {
  if (format === "jpeg") {
    // Some exporters pad after the end-of-image marker; look near the end.
    const tail = buffer.subarray(Math.max(0, buffer.length - 1024));
    for (let i = tail.length - 2; i >= 0; i -= 1) {
      if (tail[i] === 0xff && tail[i + 1] === 0xd9) return true;
    }
    return false;
  }
  if (format === "png") {
    return buffer.subarray(Math.max(0, buffer.length - 32)).includes(Buffer.from("IEND"));
  }
  return null;
}

export async function probeImageBuffer(buffer: Buffer): Promise<MediaProbe> {
  try {
    const image = sharp(buffer, { failOn: "none" });
    const metadata = await image.metadata();
    const pixels = await sharp(buffer, { failOn: "none" })
      .rotate()
      .greyscale()
      .resize(9, 8, { fit: "fill" })
      .raw()
      .toBuffer();

    return {
      facts: {
        fetched: true,
        parsed: true,
        width: metadata.width ?? null,
        height: metadata.height ?? null,
        endMarkerPresent: endMarkerPresent(buffer, metadata.format),
      },
      mediaInfo: {
        format: metadata.format ?? null,
        color_space: metadata.space ?? null,
        has_alpha: metadata.hasAlpha ?? null,
        density: metadata.density ?? null,
      },
      width: metadata.width ?? null,
      height: metadata.height ?? null,
      durationSeconds: null,
      perceptualHash: pixels.length === 72 ? differenceHash(pixels) : null,
    };
  } catch (error) {
    const message = (error as Error).message;
    // Formats sharp can't decode (HEIC from iPhones, PSD) are not corrupt.
    const unsupported = /unsupported image format|heif|no decoding plugin/i.test(message);
    return {
      facts: {
        fetched: true,
        parsed: unsupported,
        error: unsupported ? "Preview not supported for this image format." : message.slice(0, 500),
      },
      mediaInfo: unsupported ? { preview_unsupported: true } : {},
      width: null,
      height: null,
      durationSeconds: null,
      perceptualHash: null,
    };
  }
}

/** Probe whatever kind of file this is. Never throws for a broken file — that is a finding, not an error. */
export async function probeLibraryFile(asset: {
  storage_path: string;
  modality: LibraryModality;
  size_bytes: number;
  file_ext: string | null;
}): Promise<MediaProbe & { imageBuffer: Buffer | null }> {
  const empty = {
    mediaInfo: {},
    width: null,
    height: null,
    durationSeconds: null,
    perceptualHash: null,
    imageBuffer: null,
  };

  let url: string;
  let size: number;
  try {
    url = await signedUrl(asset.storage_path, WORKER_URL_TTL_SECONDS);
    size = await remoteSize(url);
  } catch (error) {
    return { ...empty, facts: { fetched: false, parsed: false, error: (error as Error).message } };
  }

  if (asset.modality === "image") {
    if (size > MAX_IMAGE_BYTES) {
      return {
        ...empty,
        facts: { fetched: true, parsed: true, error: "Image too large to inspect." },
      };
    }
    const buffer = await downloadBuffer(asset.storage_path, MAX_IMAGE_BYTES);
    return { ...(await probeImageBuffer(buffer)), imageBuffer: buffer };
  }

  if (asset.modality === "video" || asset.modality === "audio") {
    return { ...(await probeMediaUrl(url, size, asset.file_ext)), imageBuffer: null };
  }

  return { ...empty, facts: { fetched: true, parsed: true } };
}

// ── Media for models and thumbnails ─────────────────────────────────────────

export async function imageForModel(buffer: Buffer, maxEdge = 1536): Promise<Buffer> {
  return sharp(buffer, { failOn: "none" })
    .rotate()
    .resize(maxEdge, maxEdge, { fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer();
}

export async function thumbnailFromImage(buffer: Buffer): Promise<Buffer> {
  return sharp(buffer, { failOn: "none" })
    .rotate()
    .resize(640, 640, { fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 80 })
    .toBuffer();
}

async function frameAt(url: string, seconds: number, width: number): Promise<Buffer | null> {
  const result = await run(
    MEDIA_TOOL_PATHS.ffmpeg,
    [
      "-v", "error",
      "-ss", seconds.toFixed(2),
      "-i", url,
      "-frames:v", "1",
      "-vf", `scale=${width}:-2`,
      "-f", "image2pipe",
      "-c:v", "mjpeg",
      "-q:v", "4",
      "pipe:1",
    ],
    { timeoutMs: 60_000, maxStdout: 16 * 1024 * 1024 },
  );
  return result.code === 0 && result.stdout.length > 0 ? result.stdout : null;
}

/** Evenly spaced stills, skipping the very start and end (often black). */
export async function videoFrames(
  storagePath: string,
  durationSeconds: number,
  count: number,
  width = 768,
  bucket?: string,
): Promise<Array<{ seconds: number; jpeg: Buffer }>> {
  ensureMediaTooling();
  const url = await signedUrl(storagePath, WORKER_URL_TTL_SECONDS, bucket);
  const frames: Array<{ seconds: number; jpeg: Buffer }> = [];
  for (let i = 1; i <= count; i += 1) {
    const seconds = (durationSeconds * i) / (count + 1);
    const jpeg = await frameAt(url, seconds, width).catch(() => null);
    if (jpeg) frames.push({ seconds, jpeg });
  }
  return frames;
}

export async function videoThumbnail(
  storagePath: string,
  durationSeconds: number | null,
  bucket?: string,
): Promise<Buffer | null> {
  ensureMediaTooling();
  const url = await signedUrl(storagePath, WORKER_URL_TTL_SECONDS, bucket);
  const at = durationSeconds ? Math.min(1, durationSeconds * 0.1) : 0;
  const frame = await frameAt(url, at, 1280).catch(() => null);
  return frame ? thumbnailFromImage(frame) : null;
}

// Long files are judged on their first 10 minutes: enough to tell a mix's
// level, without decoding a feature-length file every day. framelog=verbose
// keeps the per-frame readings out of the log so the summary isn't cut off.
const LOUDNESS_MAX_SECONDS = 600;

/**
 * Integrated loudness (LUFS) and true peak (dBTP) of the first audio track,
 * via ffmpeg's EBU R128 meter. Null when there's no audio or it can't be read.
 */
export async function measureLoudness(storagePath: string, bucket?: string): Promise<LoudnessMeasurement | null> {
  ensureMediaTooling();
  const url = await signedUrl(storagePath, WORKER_URL_TTL_SECONDS, bucket);
  const result = await run(
    MEDIA_TOOL_PATHS.ffmpeg,
    ["-nostats", "-hide_banner", "-t", String(LOUDNESS_MAX_SECONDS), "-i", url, "-map", "0:a:0", "-vn",
      "-af", "ebur128=peak=true:framelog=verbose", "-f", "null", "-"],
    { timeoutMs: 300_000, maxStdout: 1024 },
  );
  if (result.code !== 0) return null;
  return parseEbur128Summary(result.stderr);
}

/** The first minute as mono MP3 — enough for a model to hear what it is. */
export async function audioClip(storagePath: string, maxSeconds = 60): Promise<Buffer | null> {
  ensureMediaTooling();
  const url = await signedUrl(storagePath, WORKER_URL_TTL_SECONDS);
  const result = await run(
    MEDIA_TOOL_PATHS.ffmpeg,
    ["-v", "error", "-i", url, "-t", String(maxSeconds), "-vn", "-ac", "1", "-b:a", "64k", "-f", "mp3", "pipe:1"],
    { timeoutMs: 120_000, maxStdout: 8 * 1024 * 1024 },
  );
  return result.code === 0 && result.stdout.length > 0 ? result.stdout : null;
}

// ── Repairs ─────────────────────────────────────────────────────────────────

function repairTimeout(durationSeconds: number | null): number {
  // Re-encoding runs well under real time on a server; four times the
  // duration (at least ten minutes) leaves room for slow hosts.
  return Math.max(10 * 60_000, (durationSeconds ?? 0) * 4 * 1000);
}

/** Run ffmpeg to completion (writing its own output file), reading any storage URL through the relay. */
export async function ffmpegToFile(args: string[], timeoutMs: number): Promise<void> {
  ensureMediaTooling();
  const result = await run(MEDIA_TOOL_PATHS.ffmpeg, args, { timeoutMs, maxStdout: 1024 });
  if (result.code !== 0 || result.timedOut) {
    throw new Error(result.timedOut ? "ffmpeg timed out" : result.stderr || `ffmpeg ${exitReason(result)}`);
  }
}

/** Browser-safe H.264/AAC MP4, index at the front. */
export async function reencodeVideo(url: string, outFile: string, durationSeconds: number | null): Promise<void> {
  await ffmpegToFile(
    [
      "-v", "error", "-y",
      "-i", url,
      "-map", "0:v:0", "-map", "0:a:0?",
      "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "192k",
      "-movflags", "+faststart",
      outFile,
    ],
    repairTimeout(durationSeconds),
  );
}

export async function reencodeAudio(url: string, outFile: string, durationSeconds: number | null): Promise<void> {
  await ffmpegToFile(
    ["-v", "error", "-y", "-i", url, "-vn", "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart", outFile],
    repairTimeout(durationSeconds),
  );
}

/** Same streams, no re-encode — just move the index to the front. */
export async function remuxFaststart(url: string, outFile: string, durationSeconds: number | null): Promise<void> {
  await ffmpegToFile(
    ["-v", "error", "-y", "-i", url, "-map", "0", "-c", "copy", "-movflags", "+faststart", outFile],
    repairTimeout(durationSeconds),
  );
}
