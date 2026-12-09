import { NextResponse } from "next/server";
import { loadOwnedCampaign } from "@/lib/campaigns/data";
import { errorResponse, notFound, readBody, requireUser, validId } from "@/lib/campaigns/http";
import { editCampaign } from "@/lib/campaigns/manage";
import { brandCampaignView } from "@/lib/campaigns/views";
import { maySendInHouse } from "@/lib/campaigns/inHouseRules";
import { productionOf, type ProductionMode } from "@/lib/campaigns/remixRules";
import { can, type WorkspaceRole } from "@/lib/enterprise/teamRules";

/** What this person may do on the page: change it, decide on pieces, send in-house pieces. */
function you(caller: { personId: string; role: WorkspaceRole }, campaign: { production?: ProductionMode; maker_id?: string | null }) {
  return {
    role: caller.role,
    person_id: caller.personId,
    can_edit: can(caller.role, "edit"),
    can_review: can(caller.role, "edit") || can(caller.role, "approve"),
    can_send: productionOf(campaign) === "team" && maySendInHouse(caller.personId, caller.role, campaign.maker_id),
  };
}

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
    // Reviewers and viewers open campaigns to follow them and talk in the thread; changes are for the rest.
    return NextResponse.json({ ...(await brandCampaignView(campaign)), you: you(caller, campaign) });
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
    return NextResponse.json({ ...(await brandCampaignView(updated!)), you: you(caller, updated!) });
  } catch (error) {
    return errorResponse(error, "edit campaign");
  }
}
