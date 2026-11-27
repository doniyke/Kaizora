// A Decision Layer score asked for through MCP or the CLI costs the same credits as the Decision Layer in the
// app (Charles 2026-11-27: "MCP/CLI can't be free"; "We can charge same credits" → "Ok"). The credits are held
// when the re-score is queued and kept only when a score comes back; a file that can't be scored, or an
// analysis that fails for good, gives them back. Pure.

import type { LibraryModality } from "./media.ts";

/** The Decision Layer's own price row for each kind of file (credit_action_costs, edited in Superadmin → Pricing). */
const ACTION_BY_MODALITY: Record<LibraryModality, string | null> = {
  video: "decision_layer_video",
  image: "decision_layer_image",
  audio: "decision_layer_audio",
  text: "decision_layer_text",
  document: "decision_layer_text",
  other: null,
};

/** The price row a re-score of this file is charged at; null when the file can't be scored at all. */
export function rescoreAction(modality: string | null | undefined): string | null {
  return modality && Object.hasOwn(ACTION_BY_MODALITY, modality) ? ACTION_BY_MODALITY[modality as LibraryModality] : null;
}

/** Where the analyze job carries the held credits. */
export const RESCORE_RESERVATION_KEY = "credit_reservation_id";

/** The held credits of an analyze job, if it was a paid re-score. */
export function rescoreReservation(payload: Record<string, unknown> | null | undefined): string | null {
  const id = payload?.[RESCORE_RESERVATION_KEY];
  return typeof id === "string" && id ? id : null;
}

/** Kept only when the analysis returned a score; anything else (skipped, not scorable, damaged) is refunded. */
export function keepRescoreCredits(result: Record<string, unknown> | null | undefined): boolean {
  return typeof result?.score === "number" && Number.isFinite(result.score);
}
