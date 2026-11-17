// Automatic correction planner: given the kept elements a check found weak,
// decide how the next attempt should differ — or that no supported fix exists.
// Only strategies the current image model really supports are used:
//   - prompt emphasis on the weak elements (see promptBuilder strengthen)
//   - a new seed (the generator's seed changes with every attempt)
// Pure — no server imports.

import { KEEP_ELEMENTS, type KeepElement } from "./blueprintRules.ts";

export type CorrectionPlan = {
  strengthen: KeepElement[];
  reseed: true;
  /** Shown to the creator while the retry runs, e.g. "face, hair". */
  reason: string;
};

const LABELS: Record<KeepElement, string> = {
  character_identity: "identity",
  face: "face",
  hair: "hair",
  body: "body",
  clothing: "clothing",
  product: "product",
  logo: "logo",
  brand_colors: "brand colours",
  composition: "composition",
  style: "style",
  lighting: "lighting",
  background: "background",
  melody: "melody",
  vocals: "vocals",
  lyrics: "lyrics",
  song_structure: "song structure",
};

/**
 * A plan for the next attempt, or null when nothing weak is something the
 * creator asked to keep (nothing to correct, so no retry is spent).
 */
export function planCorrection(weak: string[], kept: string[]): CorrectionPlan | null {
  const keptSet = new Set(kept);
  const strengthen = [...new Set(weak)].filter(
    (e): e is KeepElement => (KEEP_ELEMENTS as readonly string[]).includes(e) && keptSet.has(e),
  );
  if (strengthen.length === 0) return null;
  return {
    strengthen,
    reseed: true,
    reason: strengthen.map((e) => LABELS[e]).join(", "),
  };
}

/**
 * A clear motion glitch (melting hands, objects vanishing: the checker's "major"
 * or worse) gets a fresh take, like a weak kept element; small softness is only
 * shown. Glitches are random per take, so a new one usually fixes them.
 */
export const GLITCH_RETRY_MAX_SCORE = 50;
export function glitchCorrection(results: Record<string, unknown> | null | undefined): CorrectionPlan | null {
  const motion = (results || {})["motion_stability"] as { verdict?: string; score?: number } | undefined;
  if (motion?.verdict === "weak" && typeof motion.score === "number" && motion.score <= GLITCH_RETRY_MAX_SCORE) {
    return { strengthen: [], reseed: true, reason: "motion glitches" };
  }
  // Garbled or invented words ("noticeable" or worse) in the video's own voice: a fresh take.
  const speech = (results || {})["speech_clarity"] as { verdict?: string; score?: number } | undefined;
  if (speech?.verdict === "weak" && typeof speech.score === "number" && speech.score <= SPEECH_RETRY_MAX_SCORE) {
    return { strengthen: [], reseed: true, reason: "garbled speech" };
  }
  // The voice audibly changes or turns robotic ("noticeable" or worse): a fresh take.
  const voice = (results || {})["voice_consistency"] as { verdict?: string; score?: number } | undefined;
  if (voice?.verdict === "weak" && typeof voice.score === "number" && voice.score <= SPEECH_RETRY_MAX_SCORE) {
    return { strengthen: [], reseed: true, reason: "a changing voice" };
  }
  return null;
}

/** "noticeable" (75) or worse: words a viewer would notice are wrong. */
export const SPEECH_RETRY_MAX_SCORE = 75;
