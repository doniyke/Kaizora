import { NextResponse } from "next/server";
import { campaignFeePercent, loadOwnedCampaign } from "@/lib/campaigns/data";
import { badRequest, errorResponse, notFound, readBody, requireUser, validId } from "@/lib/campaigns/http";
import { normalizeReview } from "@/lib/campaigns/reputation";
import { submitReview } from "@/lib/campaigns/reviews";
import { brandCampaignView } from "@/lib/campaigns/views";

/**
 * POST /api/campaigns/:id/review — the brand reviews the creator it hired,
 * once the campaign is delivered. Sending it again within the edit window
 * changes the review.
 *   { overall, quality, communication, brief_fit: 1-5, would_hire_again: boolean,
 *     comment?: string, show_brand?: boolean }
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { id } = await params;
  if (!validId(id)) return notFound();
  const checked = normalizeReview(await readBody(req));
  if (!checked.ok) return badRequest(checked.error);
  try {
    const campaign = await loadOwnedCampaign(caller.userId, id);
    if (!campaign) return notFound("Campaign not found.");
    await submitReview(campaign, caller.userId, checked.review);
    return NextResponse.json(await brandCampaignView(campaign, await campaignFeePercent()));
  } catch (error) {
    return errorResponse(error, "review creator");
  }
}
