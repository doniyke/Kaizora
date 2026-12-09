// Remix Studio prices, each with what it costs us at worst (Charles 2026-11-15: "we can't ever lose
// on credits. We always have to have a margin of 30-40 percent"). Every price keeps at least 40% at
// the cheapest credit we sell. Since the repricing (Charles 2026-12-05, lib/creditScale.ts) that is the
// Pro annual plan, $1,200 a year for 7,020 credits a month ($0.01425), a hair under the $50 pack's
// $0.01429, so every pack and monthly plan keeps more. The 40% also has to pay for what isn't billed per
// action: Stripe (about 3%), the agent's and the quality checks' Gemini calls (lib/ai/modelPricing.ts),
// coupons and welcome credits.
//
// The repricing set video and picture prices at that floor (what Charles was shown: a 10 s Budget video
// 120 credits, Standard 360, Premium 560, a picture 18), so they cost the user 20–40% less than before;
// tools, and prices still waiting for a published rate, kept their dollar price (× 5.4).
//
// The migrations (20261122_remix_margin_prices.sql, then 20261210_credit_rescale.sql) and the built-in
// fallbacks (lib/creditPricing.ts) are this list; tests/remixMarginPrices.test.ts keeps them in step and
// holds every row to the floor. fal prices are the ones recorded in modelCatalog.ts, videoEditRules.ts,
// upscaleRules.ts and lib/ai/genUsage.ts. Pure.

import { NEW_PACKS, NEW_PLAN_MONTHLY_CREDITS } from "../creditScale.ts";

/** The cheapest credit we sell: the lower of the Pro annual plan's and the cheapest pack's. */
export const CHEAPEST_CREDIT_USD = Math.min(1200 / (NEW_PLAN_MONTHLY_CREDITS.pro * 12), ...NEW_PACKS.map((pack) => pack.price / pack.credits));
/** The smallest margin any price may have at the cheapest credit. */
export const MARGIN_FLOOR = 0.4;
// Credits are whole numbers per unit, rounded up (Charles 2026-11-15: "need to whole number meaning
// 2.2 would be 3"): a video is a whole number of credits per second.

export type PriceRow = {
  action: string;
  credits: number;
  /** What one unit of `credits` buys. */
  unit: string;
  /** The most fal (or Gemini) charges us for that unit, in USD, and what that is. */
  worstUsd: number;
  worstCase: string;
  /** False while the provider publishes no price for the worst case (it needs an invoice). */
  verified?: false;
};

const videoRows = (prefix: string, suffix: string, durations: readonly number[], perSecond: number, worstUsdPerSecond: number, worstCase: string, verified = true): PriceRow[] =>
  durations.map((d) => ({
    action: `${prefix}_${d}s${suffix}`,
    credits: Math.round(perSecond * d),
    unit: `a ${d} s video`,
    worstUsd: Math.round(worstUsdPerSecond * d * 10000) / 10000,
    worstCase,
    ...(verified ? {} : { verified: false as const }),
  }));

const ALL = [5, 10, 15, 20, 25, 30] as const;
const SHORT = [5, 10, 15] as const;

export const REMIX_PRICE_LIST: PriceRow[] = [
  // ── Video, Premium (Seedance 2.5 new videos; clip edits on Kling 4.0 at 1080p, input + output) ──
  ...videoRows("remix_project_video_480p", "", ALL, 37, 0.314, "Premium clip edits always run at 1080p on Kling ($0.157 × input + output)"),
  ...videoRows("remix_project_video_720p", "", ALL, 56, 0.473, "Seedance 2.5 at 720p, $0.473/s"),
  ...videoRows("remix_project_video_1080p", "", ALL, 98, 0.314, "Kling 1080p edit $0.314/s; Seedance 2.5 at 1080p has no published price", false),
  // ── Video, Standard (Kling 4.0; a voice ad goes to Seedance 2.0) ──
  ...videoRows("remix_project_video_480p", "_standard", SHORT, 36, 0.3024, "a voice ad on Seedance 2.0, $0.3024/s (Kling has no 480p: it runs at 720p)"),
  ...videoRows("remix_project_video_720p", "_standard", SHORT, 36, 0.3024, "a voice ad on Seedance 2.0, $0.3024/s"),
  ...videoRows("remix_project_video_1080p", "_standard", SHORT, 76, 0.235, "Kling 1080p $0.235/s; Seedance 2.0 at 1080p has no published price", false),
  // ── Video, Budget (Wan 2.7 at 720p; its price rows are keyed 480p) ──
  ...videoRows("remix_project_video_480p", "_budget", SHORT, 12, 0.1, "Wan 2.7 at 720p, $0.10/s"),
  // ── Reference video sent with a new video, per second (referenceVideoPricing.ts) ──
  { action: "remix_reference_video_second_budget", credits: 12, unit: "a second of reference video", worstUsd: 0.1, worstCase: "Wan 2.7 bills input video seconds at $0.10" },
  { action: "remix_reference_video_second_standard", credits: 22, unit: "a second of reference video", worstUsd: 0.1814, worstCase: "a voice ad on Seedance 2.0 with video input, $0.1814/s" },
  { action: "remix_reference_video_second", credits: 34, unit: "a second of reference video", worstUsd: 0.2838, worstCase: "Seedance 2.5 with video input, $0.2838/s" },
  // ── Pictures, per picture (a request makes two) ──
  { action: "remix_image", credits: 18, unit: "a picture (also each element picture and New character)", worstUsd: 0.15, worstCase: "Nano Banana Pro, $0.15" },
  { action: "remix_image_2k", credits: 18, unit: "a 2K picture", worstUsd: 0.15, worstCase: "Nano Banana Pro, $0.15" },
  { action: "remix_image_4k", credits: 36, unit: "a 4K picture", worstUsd: 0.3, worstCase: "Nano Banana Pro at 4K, $0.30" },
  { action: "remix_image_budget", credits: 7, unit: "a Budget picture", worstUsd: 0.0593, worstCase: "Nano Banana 2.1 2K, $0.0593" },
  { action: "remix_image_2k_budget", credits: 7, unit: "a Budget 2K picture", worstUsd: 0.0593, worstCase: "Nano Banana 2.1 2K, $0.0593" },
  { action: "remix_image_4k_budget", credits: 16, unit: "a Budget 4K picture", worstUsd: 0.1335, worstCase: "Nano Banana 2.1 4K, $0.1335" },
  // ── Audio and tools ──
  { action: "remix_project_audio", credits: 54, unit: "a track", worstUsd: 0.072, worstCase: "ACE-Step, 6 minutes at $0.0002/s" },
  { action: "remix_project_stems", credits: 54, unit: "a split", worstUsd: 0.252, worstCase: "Demucs, 6 minutes at $0.0007/s" },
  { action: "remix_project_captions", credits: 11, unit: "a video's captions", worstUsd: 0.02, worstCase: "Whisper on 5 minutes" },
  { action: "remix_project_voice_cleanup", credits: 71, unit: "a cleanup", worstUsd: 0.6, worstCase: "ElevenLabs isolation, 6 minutes at $0.10/min" },
  { action: "remix_project_sfx_separation", credits: 71, unit: "a separation", worstUsd: 0.6, worstCase: "SAM Audio, 6 minutes at $0.05 per 30 s" },
  { action: "remix_project_dubbing", credits: 71, unit: "a started minute of dubbing", worstUsd: 0.6, worstCase: "ElevenLabs dubbing, $0.60 a minute" },
  { action: "remix_project_lipsync", credits: 11, unit: "a second of lip-synced video", worstUsd: 0.0834, worstCase: "Sync Lipsync 2.0 Pro, $5 a minute" },
  { action: "remix_project_narration", credits: 60, unit: "a narration", worstUsd: 0.5, worstCase: "ElevenLabs v3, 5,000 characters at $0.10 per 1,000" },
  { action: "remix_project_upscale_video_standard", credits: 22, unit: "5 s of upscaled video", worstUsd: 0.144, worstCase: "ByteDance upscaler at 4K, $0.0288/s" },
  { action: "remix_project_upscale_video_premium", credits: 157, unit: "5 s of upscaled video", worstUsd: 1.3, worstCase: "Topaz at 4K, $2.60 per 10 s" },
  { action: "remix_project_upscale_image", credits: 11, unit: "an upscaled picture", worstUsd: 0.08, worstCase: "Topaz, $0.08 per 24 MP" },
  { action: "remix_project_agent_chat", credits: 11, unit: "an agent message", worstUsd: 0.07, worstCase: "Gemini 4 Argon, two calls of ~15k tokens; up to 5 calls and double price from 2026-12-01", verified: false },
];

/** The margin a price keeps at a credit value (1 - cost / revenue). */
export function marginAt(credits: number, worstUsd: number, creditUsd = CHEAPEST_CREDIT_USD): number {
  return credits > 0 ? 1 - worstUsd / (credits * creditUsd) : -Infinity;
}

/** The fewest credits that keep the floor for a cost. */
export function creditsForFloor(worstUsd: number, floor = MARGIN_FLOOR, creditUsd = CHEAPEST_CREDIT_USD): number {
  return worstUsd / ((1 - floor) * creditUsd);
}
