// Narration (Vocalist/podcaster preset, §14 "narration ... only where
// supported"): a script read aloud by an ElevenLabs stock voice
// (fal-ai/elevenlabs/tts/eleven-v3), added to the project as an audio
// reference. The creator's own voice can't be cloned through fal, so only the
// stock voices are offered, and the note says so. Pure (no server imports).
import { z } from "zod";

export const NARRATION_ACTION_KEY = "remix_project_narration";
export const NARRATION_MODEL = "fal-ai/elevenlabs/tts/eleven-v3";

/** The model's own limit (fal schema, 2026-10-30). */
export const MAX_SCRIPT_CHARS = 5000;

/** Stock voices listed by the model (fal schema, 2026-10-30). */
export const NARRATION_VOICES = [
  "Aria", "Roger", "Sarah", "Laura", "Charlie", "George", "Callum", "River", "Liam", "Charlotte",
  "Alice", "Matilda", "Will", "Jessica", "Eric", "Chris", "Brian", "Daniel", "Lily", "Bill",
] as const;

export const NARRATION_LANGUAGES = ["auto", "en", "es", "fr", "de", "it", "pt", "nl", "pl", "tr", "ru", "uk", "ar", "hi", "ta", "id", "ja", "ko", "zh"] as const;

export const NARRATION_NOTE =
  "Narration is read by an AI stock voice (ElevenLabs). Your own voice can't be used for narration here. The audio is added to this project as a reference.";

export const narrationOptionsSchema = z
  .object({
    script: z
      .string()
      .transform((s) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim())
      .pipe(z.string().min(1).max(MAX_SCRIPT_CHARS)),
    voice: z.enum(NARRATION_VOICES),
    language: z.enum(NARRATION_LANGUAGES).default("auto"),
  })
  .strict();
export type NarrationOptions = z.infer<typeof narrationOptionsSchema>;

/** Request body for fal-ai/elevenlabs/tts/eleven-v3 (verified on fal.ai 2026-10-30). */
export function buildNarrationInput(o: NarrationOptions) {
  return { text: o.script, voice: o.voice, ...(o.language === "auto" ? {} : { language_code: o.language }) };
}

export function parseNarrationOutput(data: unknown): { ok: true; url: string } | { ok: false; error: string } {
  const audio = data && typeof data === "object" ? (data as { audio?: { url?: unknown } }).audio : undefined;
  const url = typeof audio?.url === "string" ? audio.url : "";
  return /^https:\/\//.test(url) ? { ok: true, url } : { ok: false, error: "Narration returned no audio." };
}

/** Stored in the creator's own upload folder, so it is added like any upload. */
export function narrationPath(ownerId: string, id: string): string {
  return `${ownerId}/narration/${id}.mp3`;
}
