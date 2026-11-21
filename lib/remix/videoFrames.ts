// Video helpers for Remix: measure a video's length and pull still frames
// for consistency checks. Uses the bundled ffprobe/ffmpeg binaries with
// argument lists (no shell) and a private temp folder that is always removed.

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ffprobeStatic from "ffprobe-static";
import { resolveFfmpegPath } from "./ffmpeg.ts";
import { CHECKED_FRAME_FRACTIONS } from "./checkRules.ts";

const TIMEOUT_MS = 60_000;

/** Same lookup order as FFmpeg: env, the package's path, node_modules, system PATH. */
function resolveFfprobePath(): string {
  if (process.env.FFPROBE_PATH && existsSync(process.env.FFPROBE_PATH)) return process.env.FFPROBE_PATH;
  const bundled = (ffprobeStatic as { path?: string } | undefined)?.path;
  if (bundled && existsSync(bundled)) return bundled;
  const local = join(
    process.cwd(), "node_modules", "ffprobe-static", "bin", process.platform, process.arch,
    process.platform === "win32" ? "ffprobe.exe" : "ffprobe",
  );
  if (existsSync(local)) return local;
  return "ffprobe";
}

function run(binary: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(binary, args, { timeout: TIMEOUT_MS, windowsHide: true, maxBuffer: 10 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${binary.split(/[\\/]/).pop()} failed: ${String(stderr || error.message).slice(0, 300)}`));
      else resolve(String(stdout));
    });
  });
}

async function withTempFile<T>(buffer: Buffer, name: string, fn: (path: string, dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "kz-remix-video-"));
  try {
    const path = join(dir, name);
    await writeFile(path, buffer);
    return await fn(path, dir);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Duration in seconds, or null when the file has no readable duration. */
export async function probeDurationSeconds(video: Buffer): Promise<number | null> {
  return withTempFile(video, "input.mp4", async (path) => {
    const out = await run(resolveFfprobePath(), [
      "-v", "error",
      "-show_entries", "format=duration",
      "-of", "default=noprint_wrappers=1:nokey=1",
      path,
    ]);
    const seconds = Number.parseFloat(out.trim());
    return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
  });
}

/**
 * Frames at fractions of the video's length (the checked frames by default),
 * as PNG buffers, at most `maxWidth` wide (null keeps full size).
 */
export async function extractVideoFrames(
  video: Buffer,
  fractions: readonly number[] = CHECKED_FRAME_FRACTIONS,
  maxWidth: number | null = 1024,
): Promise<Buffer[]> {
  const duration = await probeDurationSeconds(video);
  if (!duration) throw new Error("The video length could not be read.");

  return withTempFile(video, "input.mp4", async (path, dir) => {
    const frames: Buffer[] = [];
    for (const [i, f] of fractions.entries()) {
      const at = Math.max(0, Math.min(duration - 0.05, duration * f));
      const out = join(dir, `frame-${i}.png`);
      await run(resolveFfmpegPath(), [
        "-y", "-hide_banner", "-loglevel", "error",
        "-ss", at.toFixed(3),
        "-i", path,
        "-frames:v", "1",
        ...(maxWidth ? ["-vf", `scale='min(${Math.floor(maxWidth)},iw)':-2`] : []),
        out,
      ]);
      frames.push(await readFile(out));
    }
    return frames;
  });
}

/**
 * JPEG frames at the given seconds (clamped inside the video), at most `maxWidth` wide: the lip sync
 * timing probe's frames (syncProbeRules.ts), each exactly where the sound was measured.
 */
export async function extractFramesAt(video: Buffer, seconds: readonly number[], maxWidth = 720): Promise<Buffer[]> {
  const duration = await probeDurationSeconds(video);
  if (!duration) throw new Error("The video length could not be read.");
  return withTempFile(video, "input.mp4", async (path, dir) => {
    const frames: Buffer[] = [];
    for (const [i, s] of seconds.entries()) {
      const at = Math.max(0, Math.min(duration - 0.05, s));
      const out = join(dir, `at-${i}.jpg`);
      await run(resolveFfmpegPath(), [
        "-y", "-hide_banner", "-loglevel", "error",
        "-ss", at.toFixed(3), "-i", path,
        "-frames:v", "1", "-q:v", "3",
        "-vf", `scale='min(${Math.floor(maxWidth)},iw)':-2`,
        out,
      ]);
      frames.push(await readFile(out));
    }
    return frames;
  });
}

/** Width and height of the first video stream. */
export async function probeVideoSize(video: Buffer): Promise<{ width: number; height: number }> {
  return withTempFile(video, "input.mp4", async (path) => {
    const out = await run(resolveFfprobePath(), [
      "-v", "error",
      "-select_streams", "v:0",
      "-show_entries", "stream=width,height",
      "-of", "csv=p=0:s=x",
      path,
    ]);
    const [width, height] = out.trim().split("x").map(Number);
    if (!(width > 0 && height > 0)) throw new Error("The video size could not be read.");
    return { width, height };
  });
}

/** Crops a video with the given FFmpeg arguments builder; returns the MP4 bytes. */
export async function cropVideo(video: Buffer, buildArgs: (input: string, output: string) => string[]): Promise<Buffer> {
  return withTempFile(video, "input.mp4", async (path, dir) => {
    const out = join(dir, "cropped.mp4");
    await run(resolveFfmpegPath(), buildArgs(path, out));
    return readFile(out);
  });
}

/** Burns a watermark image (same size as the video, transparent) over every frame (§41). */
export async function watermarkVideo(video: Buffer, overlayPng: Buffer): Promise<Buffer> {
  return withTempFile(video, "input.mp4", async (path, dir) => {
    const mark = join(dir, "mark.png");
    const out = join(dir, "preview.mp4");
    await writeFile(mark, overlayPng);
    await run(resolveFfmpegPath(), [
      "-y", "-hide_banner", "-loglevel", "error",
      "-i", path, "-i", mark,
      "-filter_complex", "[1:v][0:v]scale2ref[m][v];[v][m]overlay=0:0",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-pix_fmt", "yuv420p",
      "-c:a", "copy", "-movflags", "+faststart",
      out,
    ]);
    return readFile(out);
  });
}

/**
 * Audio preview for approval (§41): the first 30 seconds, mono 64 kbps, with a
 * short tone every 8 seconds so it can't be used as the final track.
 */
export async function audioPreview(audio: Buffer): Promise<Buffer> {
  return withTempFile(audio, "input.audio", async (path, dir) => {
    const out = join(dir, "preview.mp3");
    await run(resolveFfmpegPath(), [
      "-y", "-hide_banner", "-loglevel", "error",
      "-i", path,
      "-f", "lavfi", "-i", "sine=frequency=1200:sample_rate=44100:duration=30",
      "-filter_complex",
      "[1:a]volume='if(lt(mod(t,8),0.35),0.25,0)':eval=frame[tone];[0:a]atrim=0:30,aformat=channel_layouts=mono[main];[main][tone]amix=inputs=2:duration=first:normalize=0",
      "-ac", "1", "-b:a", "64k",
      out,
    ]);
    return readFile(out);
  });
}

/** Mono 32-bit float samples at the given rate, at most maxSeconds from the start (tempo/key measuring). */
export async function decodeAudioPcm(audio: Buffer, sampleRate: number, maxSeconds: number): Promise<Float32Array> {
  return withTempFile(audio, "input.audio", async (path, dir) => {
    const out = join(dir, "samples.f32");
    await run(resolveFfmpegPath(), [
      "-y", "-hide_banner", "-loglevel", "error",
      "-i", path,
      "-t", String(maxSeconds),
      "-vn", "-ac", "1", "-ar", String(sampleRate), "-f", "f32le",
      out,
    ]);
    const bytes = await readFile(out);
    return new Float32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4));
  });
}

/** A piece of a video or audio file (re-encoded so the cut is exact), from `start` for `seconds`. */
export async function trimMedia(media: Buffer, start: number, seconds: number, kind: "video" | "audio"): Promise<Buffer> {
  return withTempFile(media, kind === "video" ? "input.mp4" : "input.audio", async (path, dir) => {
    const out = join(dir, kind === "video" ? "piece.mp4" : "piece.mp3");
    await run(resolveFfmpegPath(), [
      "-y", "-hide_banner", "-loglevel", "error",
      "-ss", String(start), "-t", String(seconds), "-i", path,
      ...(kind === "video" ? ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac"] : ["-c:a", "libmp3lame", "-b:a", "192k"]),
      out,
    ]);
    return readFile(out);
  });
}

/** A video's own sound as a small mono MP3, or null when it has no sound. */
export async function videoSoundtrack(video: Buffer): Promise<Buffer | null> {
  return withTempFile(video, "input.mp4", async (path, dir) => {
    const out = join(dir, "sound.mp3");
    try {
      await run(resolveFfmpegPath(), ["-y", "-hide_banner", "-loglevel", "error", "-i", path, "-vn", "-ac", "1", "-b:a", "64k", out]);
      return await readFile(out);
    } catch {
      return null;
    }
  });
}

/**
 * A small copy of a video WITH its sound for an AI check that watches and listens (short side 480 px so
 * mouths stay readable, 12 fps, at most 30 s): a megabyte or two, sent inline. Null when it has no sound.
 */
export async function soundCheckCopy(video: Buffer): Promise<Buffer | null> {
  return withTempFile(video, "input.mp4", async (path, dir) => {
    const out = join(dir, "check.mp4");
    try {
      await run(resolveFfmpegPath(), [
        "-y", "-hide_banner", "-loglevel", "error", "-i", path, "-t", "30",
        "-map", "0:v:0", "-map", "0:a:0",
        "-vf", "scale='if(gt(iw,ih),-2,480)':'if(gt(iw,ih),480,-2)',fps=12", "-c:v", "libx264", "-preset", "veryfast", "-crf", "30", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "64k", "-ac", "1", "-movflags", "+faststart", out,
      ]);
      return await readFile(out);
    } catch {
      return null;
    }
  });
}

/** The very last frame of a video, as a PNG. */
export async function lastVideoFrame(video: Buffer): Promise<Buffer> {
  return withTempFile(video, "input.mp4", async (path, dir) => {
    const out = join(dir, "last.png");
    await run(resolveFfmpegPath(), ["-y", "-hide_banner", "-loglevel", "error", "-sseof", "-0.15", "-i", path, "-frames:v", "1", "-update", "1", out]);
    return readFile(out);
  });
}

/**
 * Shots joined into one video (re-encoded to one consistent stream). With
 * `audio`, that track replaces the shots' own sound, so music runs unbroken
 * across the joins.
 */
export async function joinVideos(shots: Buffer[], audio?: Buffer | null): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), "kz-remix-join-"));
  try {
    const names: string[] = [];
    for (const [i, shot] of shots.entries()) {
      const name = join(dir, `shot-${i}.mp4`);
      await writeFile(name, shot);
      names.push(name);
    }
    const list = join(dir, "list.txt");
    // Temp names have no quotes; slashes are made forward for ffmpeg's list format.
    await writeFile(list, names.map((n) => `file '${n.split("\\").join("/")}'`).join("\n"));
    const joined = join(dir, "joined.mp4");
    await run(resolveFfmpegPath(), [
      "-y", "-hide_banner", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list,
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", joined,
    ]);
    if (!audio) return readFile(joined);
    const track = join(dir, "track.audio");
    await writeFile(track, audio);
    const out = join(dir, "final.mp4");
    await run(resolveFfmpegPath(), [
      "-y", "-hide_banner", "-loglevel", "error", "-i", joined, "-i", track,
      "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-shortest", "-movflags", "+faststart", out,
    ]);
    return readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * A clip ready for the video edit model: at most `seconds` long, the longer
 * side at most 1920 px (the shorter at least 720), 30 fps, H.264 with its sound.
 * Big phone/4K files make the edit model fail; this is what it handles best.
 */
export async function prepareEditClip(video: Buffer, seconds: number): Promise<Buffer> {
  return withTempFile(video, "input.mp4", async (path, dir) => {
    const out = join(dir, "edit.mp4");
    await run(resolveFfmpegPath(), [
      "-y", "-hide_banner", "-loglevel", "error", "-t", String(seconds), "-i", path,
      "-vf", "scale='if(gt(iw,ih),min(1920,iw),-2)':'if(gt(iw,ih),-2,min(1920,ih))',scale='max(720,iw)':-2,fps=30",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart",
      out,
    ]);
    return readFile(out);
  });
}

/**
 * Two clips joined into one: the second fitted to the first's frame (an edit of
 * the creator's clip, then the part made from the elements, which can differ in
 * size), silence where a part has no sound, cut to `seconds`.
 */
export async function joinFitted(first: Buffer, second: Buffer, seconds: number): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), "kz-remix-extend-"));
  try {
    const a = join(dir, "a.mp4");
    const b = join(dir, "b.mp4");
    await writeFile(a, first);
    await writeFile(b, second);
    const probe = (path: string, entries: string, stream: string) =>
      run(resolveFfprobePath(), ["-v", "error", "-select_streams", stream, "-show_entries", entries, "-of", "csv=p=0", path]);
    const [w, h] = (await probe(a, "stream=width,height", "v:0")).trim().split(",").map((n) => Math.round(Number(n) / 2) * 2);
    if (!w || !h) throw new Error("the first clip has no picture size");
    const length = async (path: string) => Number.parseFloat((await run(resolveFfprobePath(), ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path])).trim());
    const [lenA, lenB] = await Promise.all([length(a), length(b)]);
    const sound = await Promise.all([a, b].map(async (p) => (await probe(p, "stream=index", "a")).trim().length > 0));
    const inputs = ["-i", a, "-i", b];
    const audioIn: string[] = [];
    let next = 2;
    for (const has of sound) {
      if (has) audioIn.push(`[${audioIn.length}:a]`);
      else {
        inputs.push("-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo");
        audioIn.push(`[${next++}:a]`);
      }
    }
    const fit = `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1,fps=30,format=yuv420p`;
    const filter = [
      `[0:v]${fit}[v0]`,
      `[1:v]${fit}[v1]`,
      `${audioIn[0]}aresample=44100,aformat=channel_layouts=stereo,apad,atrim=0:${lenA.toFixed(3)}[a0]`,
      `${audioIn[1]}aresample=44100,aformat=channel_layouts=stereo,apad,atrim=0:${lenB.toFixed(3)}[a1]`,
      "[v0][a0][v1][a1]concat=n=2:v=1:a=1[v][a]",
    ].join(";");
    const out = join(dir, "joined.mp4");
    await run(resolveFfmpegPath(), [
      "-y", "-hide_banner", "-loglevel", "error", ...inputs, "-filter_complex", filter,
      "-map", "[v]", "-map", "[a]", "-t", seconds.toFixed(2),
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-c:a", "aac", "-movflags", "+faststart", out,
    ]);
    return readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** A video's picture size, or null. */
export async function videoSize(video: Buffer): Promise<{ width: number; height: number } | null> {
  return withTempFile(video, "input.mp4", async (path) => {
    const out = await run(resolveFfprobePath(), ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", path]);
    const [width, height] = out.trim().split(",").map(Number);
    return width > 0 && height > 0 ? { width, height } : null;
  });
}
