import { NextResponse } from "next/server";
import { campaignFeePercent, loadOwnedCampaign } from "@/lib/campaigns/data";
import { errorResponse, notFound, readBody, requireUser, validId } from "@/lib/campaigns/http";
import { editCampaign } from "@/lib/campaigns/manage";
import { brandCampaignView } from "@/lib/campaigns/views";

type Params = { params: Promise<{ id: string }> };

/** GET /api/campaigns/:id — everything the brand's campaign page shows. */
export async function GET(req: Request, { params }: Params) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { id } = await params;
  if (!validId(id)) return notFound();
  try {
    const campaign = await loadOwnedCampaign(caller.userId, id);
    if (!campaign) return notFound("Campaign not found.");
    return NextResponse.json(await brandCampaignView(campaign, await campaignFeePercent()));
  } catch (error) {
    return errorResponse(error, "load campaign");
  }
}

/** PATCH /api/campaigns/:id — edit the brief or the settings. */
export async function PATCH(req: Request, { params }: Params) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { id } = await params;
  if (!validId(id)) return notFound();
  try {
    const campaign = await loadOwnedCampaign(caller.userId, id);
    if (!campaign) return notFound("Campaign not found.");
    await editCampaign(campaign, await readBody(req));
    const updated = await loadOwnedCampaign(caller.userId, id);
    return NextResponse.json(await brandCampaignView(updated!, await campaignFeePercent()));
  } catch (error) {
    return errorResponse(error, "edit campaign");
  }
}
