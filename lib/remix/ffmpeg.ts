// Runs FFmpeg for the audio-effects remix without a shell. Arguments are
// passed as a list, so nothing in the (validated) filter chain or the temp
// paths can be interpreted as a command.

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import ffmpegStatic from "ffmpeg-static";
import { DEFAULT_AUDIO_FILTERS } from "./audioFilters.ts";

const FFMPEG_TIMEOUT_MS = 60_000;

/** Same lookup order as the rest of the app: env, bundled binary, system PATH. */
export function resolveFfmpegPath(): string {
  const candidates = [
    process.env.FFMPEG_PATH,
    ffmpegStatic || null,
    resolve(
      process.cwd(),
      "node_modules",
      "ffmpeg-static",
      process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg",
    ),
  ];
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  return "ffmpeg";
}

export function buildAudioFilterArgs(
  inputPath: string,
  outputPath: string,
  filters: string,
): string[] {
  return [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-i",
    inputPath,
    "-af",
    filters,
    "-codec:a",
    "libmp3lame",
    "-q:a",
    "2",
    outputPath,
  ];
}

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    execFile(
      resolveFfmpegPath(),
      args,
      { timeout: FFMPEG_TIMEOUT_MS, windowsHide: true, maxBuffer: 10 * 1024 * 1024 },
      (error, _stdout, stderr) => {
        if (error) {
          reject(new Error(`ffmpeg failed: ${String(stderr || error.message).slice(0, 500)}`));
        } else {
          resolvePromise();
        }
      },
    );
  });
}

export type AppliedFilters = "requested" | "default" | "none";

/**
 * Applies a validated filter chain to an audio buffer and returns MP3 bytes.
 * Falls back to loudness normalisation, then to the original audio, matching
 * the previous behaviour. Each call works in its own temp folder, which is
 * always removed.
 */
export async function applyAudioFilters(
  input: Buffer,
  filters: string,
): Promise<{ buffer: Buffer; applied: AppliedFilters }> {
  const dir = await mkdtemp(join(tmpdir(), "kz-remix-audio-"));
  const inputPath = join(dir, "input.mp3");
  const outputPath = join(dir, "output.mp3");

  try {
    await writeFile(inputPath, input);

    let applied: AppliedFilters = "requested";
    try {
      await runFfmpeg(buildAudioFilterArgs(inputPath, outputPath, filters));
    } catch (error) {
      console.error("[remix/ffmpeg] filters failed, normalising instead", {
        message: error instanceof Error ? error.message : String(error),
      });
      try {
        if (filters === DEFAULT_AUDIO_FILTERS) throw error;
        await runFfmpeg(buildAudioFilterArgs(inputPath, outputPath, DEFAULT_AUDIO_FILTERS));
        applied = "default";
      } catch {
        await copyFile(inputPath, outputPath);
        applied = "none";
      }
    }

    return { buffer: await readFile(outputPath), applied };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
