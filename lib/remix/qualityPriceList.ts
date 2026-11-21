import { getActionCost } from "@/lib/credits";
import { QUALITY_TIERS, qualitySamples, type QualityTier } from "@/lib/remix/qualityRules";

export type QualityPriceList = Record<QualityTier, { video10s: number; image: number }>;

/** Credits per quality for a 10 s video and an image request: what the Quality switch shows before anything runs. */
export async function qualityPriceList(): Promise<QualityPriceList> {
  return Object.fromEntries(
    await Promise.all(
      QUALITY_TIERS.map(async (tier) => {
        const s = qualitySamples(tier);
        const [video, image] = await Promise.all([getActionCost(s.video.actionKey), getActionCost(s.image.actionKey)]);
        return [tier, { video10s: video * s.video.count, image: image * s.image.count }] as const;
      }),
    ),
  ) as QualityPriceList;
}
