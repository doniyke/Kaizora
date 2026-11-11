// Sound-effect separation (§14 audio tools): the creator names a sound ("dog
// barking", "rain") and AI (fal-ai/sam-audio/separate) splits an audio result
// or reference into that sound alone and the track without it. Separated from
// the existing audio, never regenerated. Pure (no server imports).
import { z } from "zod";

export const SFX_ACTION_KEY = "remix_project_sfx_separation";
export const SFX_MODEL = "fal-ai/sam-audio/separate";

/** Longest audio we separate (a run must finish well inside the route's time limit). */
export const MAX_SFX_SECONDS = 360;

export const SFX_FILES = { sound: "sound.mp3", rest: "rest.mp3", info: "sfx.json" } as const;

export const SFX_NOTE =
  "The sound you name is separated from this audio by AI, not regenerated: expect some leftover sound in each file. A new separation replaces the last one.";

/** Plain words only: no control characters, 2 to 80 characters. */
export const sfxOptionsSchema = z
  .object({
    sound: z
      .string()
      .transform((s) => s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim())
      .pipe(z.string().min(2).max(80)),
  })
  .strict();

/** `<owner>/sfx/<versionId | ref-<id>>/` holds the latest separation. */
export function sfxFolder(ownerId: string, key: string): string {
  return `${ownerId}/sfx/${key}`;
}

/** Request body for fal-ai/sam-audio/separate (verified on fal.ai 2026-10-30). */
export function buildSamAudioInput(audioUrl: string, sound: string) {
  // "quality": in the faster "balanced" mode the drums of a real song came out nearly silent (live test, 2026-11-05).
  return { audio_url: audioUrl, prompt: sound, acceleration: "quality" as const, output_format: "mp3" as const };
}

/** Both files as https URLs, or the run counts as failed (and is refunded). */
export function parseSamAudioOutput(data: unknown): { ok: true; sound: string; rest: string } | { ok: false; error: string } {
  const o = data && typeof data === "object" ? (data as Record<string, { url?: unknown } | undefined>) : {};
  const url = (k: string) => (typeof o[k]?.url === "string" && /^https:\/\//.test(o[k]!.url as string) ? (o[k]!.url as string) : "");
  const sound = url("target");
  const rest = url("residual");
  return sound && rest ? { ok: true, sound, rest } : { ok: false, error: "Sound separation returned no audio." };
}
