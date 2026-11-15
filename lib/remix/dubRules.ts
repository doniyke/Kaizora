// Dubbing (Vocalist/podcaster preset: "translation/dubbing ... only where
// supported and consented"): AI translation of the speech in an audio/video
// result or reference into another language, in the original speaker's voice
// (fal-ai/elevenlabs/dubbing). The creator must confirm voice consent first.
// No lip-sync: mouths keep their original movement. Pure (no server imports).
import { z } from "zod";

export const DUB_ACTION_KEY = "remix_project_dubbing";
export const DUB_MODEL = "fal-ai/elevenlabs/dubbing";

/** Longest media we dub (a run must finish well inside the route's time limit). */
export const MAX_DUB_SECONDS = 300;

/** Started minutes of a file: dubbing is priced per started minute, as fal charges ($0.60 a minute; marginRules.ts). */
export function dubMinutes(seconds: number): number {
  return Math.max(1, Math.ceil(seconds / 60 - 1e-9));
}

/** The credits for dubbing a file of this length at the per-minute price. */
export function dubCredits(perMinute: number, seconds: number): number {
  return perMinute * dubMinutes(seconds);
}

/** Target languages (ISO 639-1) supported by the ElevenLabs dubbing model. */
export const DUB_LANGUAGES = ["en", "es", "fr", "de", "it", "pt", "nl", "pl", "tr", "ru", "uk", "ar", "hi", "ta", "id", "ja", "ko", "zh"] as const;
export type DubLanguage = (typeof DUB_LANGUAGES)[number];

export const DUB_CONSENT_TEXT = "This is my voice, or I have the speaker's permission to dub their voice into another language.";

export const DUB_NOTE =
  "Dubbed by AI: the speech is translated and spoken in a copy of the original voice. Lips are not re-synced, so mouths won't match the new words. Check the translation before publishing. Priced per started minute.";

/** Consent must be given as the literal `true` on every request. */
export const dubOptionsSchema = z
  .object({
    language: z.enum(DUB_LANGUAGES),
    voiceConsent: z.literal(true),
  })
  .strict();

/** `<owner>/dub/<versionId | ref-<id>>/<lang>.(mp4|mp3)` plus `<lang>.json` (the consent record). */
export function dubFolder(ownerId: string, key: string): string {
  return `${ownerId}/dub/${key}`;
}

export function dubFileName(language: DubLanguage, mediaType: "audio" | "video"): string {
  return `${language}.${mediaType === "video" ? "mp4" : "mp3"}`;
}

/** "es.mp4" → { language: "es", ext: "mp4" }; anything else → null. */
export function dubFromFile(name: string): { language: DubLanguage; ext: "mp4" | "mp3" } | null {
  const m = /^([a-z]{2})\.(mp4|mp3)$/.exec(name);
  return m && (DUB_LANGUAGES as readonly string[]).includes(m[1]) ? { language: m[1] as DubLanguage, ext: m[2] as "mp4" | "mp3" } : null;
}

/** Request body for fal-ai/elevenlabs/dubbing (verified on fal.ai 2026-10-30). */
export function buildDubInput(mediaUrl: string, mediaType: "audio" | "video", language: DubLanguage) {
  return mediaType === "video" ? { video_url: mediaUrl, target_lang: language } : { audio_url: mediaUrl, target_lang: language };
}

/** The dubbed file (video for a video source, audio otherwise) as an https URL. */
export function parseDubOutput(data: unknown, mediaType: "audio" | "video"): { ok: true; url: string } | { ok: false; error: string } {
  const o = data && typeof data === "object" ? (data as Record<string, { url?: unknown } | undefined>) : {};
  const url = o[mediaType]?.url;
  return typeof url === "string" && /^https:\/\//.test(url) ? { ok: true, url } : { ok: false, error: "Dubbing returned no file." };
}

/** What is stored next to each dub: who consented, to what, and when. */
export function consentRecord(userId: string, language: DubLanguage, at: Date) {
  return { language, voiceConsent: true, consentText: DUB_CONSENT_TEXT, consentedBy: userId, consentedAt: at.toISOString(), model: DUB_MODEL };
}
