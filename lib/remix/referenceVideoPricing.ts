// Reference videos on a new video cost extra at fal (Charles 2026-11-15: "Maybe adding the video
// reference add additional costs but we need to account for it when we set the final credit
// allocation"). fal bills every second of reference video it is sent, on top of the video it
// makes: Wan 2.7 reference-to-video "billing duration is input video + output video", Kling 4.0
// "billed on the input plus output length". Charles's Budget test the same day: a 10 s video from
// a 10 s clip cost $2.00, 20 billed seconds, while the price only counted the 10 s made.
//
// So each reference video is cut to the video's length before it is sent (the model only uses
// that much), and those seconds are priced per quality from superadmin rows. A clip edit sends
// only the clip being edited, which is already in its price. Pure.

import { editSource, extendPlan, hasSpokenLines } from "./videoEditRules.ts";
import { wantsSpeech } from "./voiceRules.ts";

export const REFERENCE_VIDEO_ACTION = "remix_reference_video_second";

/** Credits per second of reference video until superadmin sets a row (at least 40% at the cheapest credit; marginRules.ts). */
export const REFERENCE_VIDEO_FALLBACK_CREDITS = { budget: 12, standard: 22, premium: 34 } as const;

/** The price row for one second of reference video at this quality (Premium: the base row). */
export function referenceVideoActionKey(quality?: string | null): string {
  return quality === "budget" || quality === "standard" ? `${REFERENCE_VIDEO_ACTION}_${quality}` : REFERENCE_VIDEO_ACTION;
}

/** A reference video longer than the video being made is cut to that length before it is sent. */
export function referenceNeedsCut(refSeconds: number | null | undefined, outputSeconds: number): boolean {
  return typeof refSeconds === "number" && refSeconds > outputSeconds + 0.5;
}

/** Seconds of one reference video sent with a video of `outputSeconds` (a length not measured counts as the whole video). */
export function sentVideoSeconds(refSeconds: number | null | undefined, outputSeconds: number): number {
  if (typeof refSeconds !== "number" || refSeconds <= 0) return outputSeconds;
  return referenceNeedsCut(refSeconds, outputSeconds) ? outputSeconds : refSeconds;
}

type PlanRef = { role: string; media: string; position: number; durationSeconds?: number | null };
type Plan = {
  output: { type: string; duration?: number; sound?: "original" | "new" | null };
  texts?: ReadonlyArray<{ label: string; content: string }> | null;
  instruction?: string | null;
};

/**
 * Whole seconds of reference video the plan sends to the video model: 0 for a picture, a song,
 * a clip edit (alone or continued from the elements, which sends no video) or no video at all.
 * The same choice the generator makes (falVideoGenerator: editSource, then extendPlan).
 */
export function referenceVideoSeconds(plan: Plan, refs: readonly PlanRef[]): number {
  const seconds = plan.output.duration;
  if (plan.output.type !== "video" || !seconds) return 0;
  const asRefs = refs.map((r) => ({ ...r, url: "" }));
  const lines = hasSpokenLines(plan.texts);
  if (editSource(asRefs, seconds, lines, plan.output.sound)) return 0;
  if (extendPlan(asRefs, seconds, lines || wantsSpeech(plan.instruction), plan.output.sound)) return 0;
  const sent = refs.filter((r) => r.media === "video").reduce((sum, r) => sum + sentVideoSeconds(r.durationSeconds, seconds), 0);
  return sent > 0 ? Math.ceil(sent - 1e-9) : 0;
}

/** What the plan card says when reference videos add to the price. */
export function referenceVideoNote(seconds: number, credits: number, videos: number): string {
  const what = videos > 1 ? `your ${videos} reference videos` : "your reference video";
  return `This price includes ${seconds} s of ${what} (+${credits} credits): the video model is paid for every second of video it is sent, as well as the video it makes. Each one is cut to your video's length first.`;
}
