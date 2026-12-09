import { REMIX_PRICE_LIST } from "./remix/marginRules.ts";

/**
 * Prices used when a credit_action_costs row is missing (a database the migrations haven't reached).
 * Remix Studio prices are its margin list (lib/remix/marginRules.ts: at least 40% at the cheapest
 * credit), so a missing row never means a free or under-priced generation. Superadmin edits the rows.
 */
export const CREDIT_COST_FALLBACKS: Record<string, number> = {
  // Decision Layer and the first remix flow: their prices of 2026-12-09 × 5.4 (the repricing, lib/creditScale.ts).
  decision_layer_image: 54,
  decision_layer_video: 87,
  decision_layer_text: 33,
  decision_layer_audio: 54,
  // Long videos (20–30 s) stay out: a missing row means "not offered" until superadmin prices it.
  ...Object.fromEntries(REMIX_PRICE_LIST.filter((row) => !/_(20|25|30)s$/.test(row.action)).map((row) => [row.action, row.credits])),
  // The first remix flow (before projects).
  remix_audio: 130,
  remix_video_5s: 162,
  remix_video_10s: 270,
};

export function getFallbackCreditCost(
  action: string | null | undefined,
): number | null {
  if (!action) return null;
  return CREDIT_COST_FALLBACKS[action] ?? null;
}

export function getRemixCreditActionKey(
  mode: string,
  durationSeconds?: number,
): string {
  if (["video", "vid2vid"].includes(mode)) {
    return durationSeconds === 10 ? "remix_video_10s" : "remix_video_5s";
  }
  if (["audio", "aud2aud"].includes(mode)) return "remix_audio";
  return "remix_image";
}
