import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { getActionCost } from "@/lib/credits";
import { QUALITY_TIERS, qualitySamples } from "@/lib/remix/qualityRules";

/** GET — credits per quality for a 10 s video and an image request, shown on the switch before anything runs. */
export async function GET(req: NextRequest) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  const prices = Object.fromEntries(
    await Promise.all(
      QUALITY_TIERS.map(async (tier) => {
        const s = qualitySamples(tier);
        const [video, image] = await Promise.all([getActionCost(s.video.actionKey), getActionCost(s.image.actionKey)]);
        return [tier, { video10s: video * s.video.count, image: image * s.image.count }] as const;
      }),
    ),
  );
  return NextResponse.json({ success: true, prices });
}
