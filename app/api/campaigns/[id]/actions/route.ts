import { NextResponse } from "next/server";
import { REDRAFT_NOTE_MAX } from "@/lib/campaigns/brief";
import { loadOwnedCampaign } from "@/lib/campaigns/data";
import { cancelCampaign } from "@/lib/campaigns/hiring";
import { badRequest, errorResponse, notFound, readBody, requireUser, text, validId } from "@/lib/campaigns/http";
import { brandCampaignAction, type BrandCampaignAction } from "@/lib/campaigns/manage";

const ACTIONS = new Set<BrandCampaignAction | "cancel">(["approve_brief", "redraft_brief", "find_creators", "produce_with_agent", "cancel"]);

/** POST /api/campaigns/:id/actions — { action: approve_brief | redraft_brief | find_creators | produce_with_agent | cancel, note? } */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { id } = await params;
  if (!validId(id)) return notFound();
  const { action, note } = await readBody(req);
  if (typeof action !== "string" || !ACTIONS.has(action as BrandCampaignAction)) return badRequest("Unknown action.");
  try {
    const campaign = await loadOwnedCampaign(caller.userId, id);
    if (!campaign) return notFound("Campaign not found.");
    if (action === "cancel") await cancelCampaign(campaign);
    else await brandCampaignAction(campaign, action as BrandCampaignAction, text(note, REDRAFT_NOTE_MAX));
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error, `campaign action ${action}`);
  }
}
