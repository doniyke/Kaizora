// Voice cleanup (Vocalist/podcaster preset): AI voice isolation
// (fal-ai/elevenlabs/audio-isolation) removes background noise, music and
// room sound from an audio result or an audio reference, keeping the voice.
// It is a cleaned copy, never a regenerated voice. Pure (no server imports).

export const VOICE_CLEAN_ACTION_KEY = "remix_project_voice_cleanup";
export const VOICE_CLEAN_MODEL = "fal-ai/elevenlabs/audio-isolation";

/** Longest audio we clean (a run must finish well inside the route's time limit). */
export const MAX_VOICE_CLEAN_SECONDS = 360;

export const VOICE_CLEAN_FILE = "voice-clean.mp3";

export const VOICE_CLEAN_NOTE =
  "Voice cleanup keeps the voice and removes background noise, music and room sound, by AI. It cleans your recording; it does not regenerate the voice. Listen before using it.";

/** Cleaned voice lives apart from stems: `<owner>/voice/<versionId | ref-<id>>/voice-clean.mp3`. */
export function voiceCleanFolder(ownerId: string, key: string): string {
  return `${ownerId}/voice/${key}`;
}

export function voiceCleanPath(ownerId: string, key: string): string {
  return `${voiceCleanFolder(ownerId, key)}/${VOICE_CLEAN_FILE}`;
}

/** Request body for fal-ai/elevenlabs/audio-isolation (verified on fal.ai 2026-10-30). */
export function buildIsolationInput(audioUrl: string) {
  return { audio_url: audioUrl };
}

/** The cleaned file's URL; anything but an https URL counts as a failed run (refunded). */
export function parseIsolationOutput(data: unknown): { ok: true; url: string } | { ok: false; error: string } {
  const audio = data && typeof data === "object" ? (data as { audio?: { url?: unknown } }).audio : undefined;
  const url = typeof audio?.url === "string" ? audio.url : "";
  return /^https:\/\//.test(url) ? { ok: true, url } : { ok: false, error: "Voice cleanup returned no audio." };
}
