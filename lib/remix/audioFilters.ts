// Validation for the FFmpeg audio filter chain the audio-effects remix asks an
// LLM to write. The chain is derived from user prompts, so it is untrusted:
// only plain, known audio filters are allowed — nothing that can read files
// (amovie, sendcmd), load plugins (ladspa, lv2) or address other streams.

/** The fallback chain used whenever generated filters are missing or rejected. */
export const DEFAULT_AUDIO_FILTERS = "loudnorm=I=-14:TP=-1:LRA=11";

const ALLOWED_AUDIO_FILTERS = new Set([
  "equalizer",
  "bass",
  "treble",
  "highshelf",
  "lowshelf",
  "highpass",
  "lowpass",
  "bandpass",
  "bandreject",
  "loudnorm",
  "dynaudnorm",
  "acompressor",
  "alimiter",
  "volume",
  "aecho",
  "chorus",
  "flanger",
  "aphaser",
  "vibrato",
  "tremolo",
  "asetrate",
  "aresample",
  "atempo",
]);

const MAX_CHAIN_LENGTH = 500;
const MAX_FILTERS = 12;

// Option values: numbers, units (dB), keys, `:` separators and simple
// arithmetic such as `44100*1.05`. No quotes, slashes, spaces, brackets,
// semicolons or escapes — so no paths, stream labels or extra chains.
const OPTIONS_PATTERN = /^[A-Za-z0-9_.:=*+-]+$/;
const NAME_PATTERN = /^[a-z0-9_]+$/;

export type AudioFilterCheck =
  | { ok: true; filters: string }
  | { ok: false; reason: string };

/** Strips the markdown fences and wrapping quotes LLMs tend to add. */
export function cleanGeneratedFilters(raw: string): string {
  return raw
    .replace(/```[a-z]*/gi, "")
    .trim()
    .replace(/^["'`]+|["'`]+$/g, "")
    .trim();
}

export function validateAudioFilterChain(chain: string): AudioFilterCheck {
  if (!chain) return { ok: false, reason: "empty filter chain" };
  if (chain.length > MAX_CHAIN_LENGTH) return { ok: false, reason: "filter chain too long" };

  const segments = chain.split(",");
  if (segments.length > MAX_FILTERS) return { ok: false, reason: "too many filters" };

  for (const segment of segments) {
    const eq = segment.indexOf("=");
    const name = eq === -1 ? segment : segment.slice(0, eq);
    const options = eq === -1 ? "" : segment.slice(eq + 1);

    if (!NAME_PATTERN.test(name)) {
      return { ok: false, reason: `invalid filter name "${name}"` };
    }
    if (!ALLOWED_AUDIO_FILTERS.has(name)) {
      return { ok: false, reason: `filter "${name}" is not allowed` };
    }
    if (eq !== -1 && !OPTIONS_PATTERN.test(options)) {
      return { ok: false, reason: `invalid options for "${name}"` };
    }
  }

  return { ok: true, filters: chain };
}

/** The chain to run: the generated one if it validates, otherwise the default. */
export function safeAudioFilterChain(raw: string | null | undefined): {
  filters: string;
  rejected: string | null;
} {
  const cleaned = cleanGeneratedFilters(raw || "");
  const check = validateAudioFilterChain(cleaned);
  return check.ok
    ? { filters: check.filters, rejected: null }
    : { filters: DEFAULT_AUDIO_FILTERS, rejected: check.reason };
}
