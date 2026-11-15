// The Budget / Standard / Premium switch next to the studio prompt (Charles
// 2026-11-07: "the user doesn't have a way to switch between premium and budget
// friendly generations"). Pure — no server imports.
import { QUALITY_TIERS, type QualityTier } from "./modelCatalog.ts";
import { remixOutputActionKey } from "./pricing.ts";
import { candidateCount } from "./candidateRules.ts";

export { QUALITY_TIERS, type QualityTier };

/** New creators start on Budget (Charles 2026-11-12: "Use the Budget model, it's the cheapest, while we're figuring this out"). */
export const DEFAULT_QUALITY: QualityTier = "budget";

export const QUALITY_INFO: Record<QualityTier, { label: string; summary: string }> = {
  // Wan is the slowest on fal (Charles 2026-11-15: 14 min for a 10 s video).
  budget: { label: "Budget", summary: "Cheapest, but slow (about 15 min a video) · up to 720p and 15 s" },
  standard: { label: "Standard", summary: "Great quality for less · video 720p" },
  premium: { label: "Premium", summary: "Best model, most detail · video 720p" },
};

export function isQualityTier(v: unknown): v is QualityTier {
  return typeof v === "string" && (QUALITY_TIERS as readonly string[]).includes(v);
}

/** The sample outputs priced on the switch: a 10 s video and one image request. */
export function qualitySamples(tier: QualityTier) {
  const q = tier === "premium" ? {} : { quality: tier };
  const video = { type: "video", resolution: tier === "budget" ? "480p" : "720p", duration: 10, ...q };
  const image = { type: "image", resolution: "1K", ...(tier === "budget" ? { quality: "budget" } : {}) };
  return {
    video: { actionKey: remixOutputActionKey(video), count: candidateCount(video) },
    image: { actionKey: remixOutputActionKey(image), count: candidateCount(image) },
  };
}
