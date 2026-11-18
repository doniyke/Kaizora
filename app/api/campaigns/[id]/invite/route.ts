import { NextResponse } from "next/server";
import { inviteCreator } from "@/lib/campaigns/agents";
import { loadOwnedCampaign } from "@/lib/campaigns/data";
import { badRequest, errorResponse, notFound, readBody, requireUser, validId } from "@/lib/campaigns/http";

/**
 * POST /api/campaigns/:id/invite — { creator_id }: the brand asks for a creator by name. Before the
 * brief is approved the invite waits ({ queued: true }); after, the agents agree a price and the
 * creator is on the shortlist ({ status, price_cents, counter_cents }).
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { id } = await params;
  if (!validId(id)) return notFound();
  const body = await readBody(req);
  const creatorId = String(body.creator_id ?? "");
  if (!validId(creatorId)) return badRequest("Choose a creator.");
  try {
    const campaign = await loadOwnedCampaign(caller.userId, id);
    if (!campaign) return notFound("Campaign not found.");
    return NextResponse.json({ ok: true, ...(await inviteCreator(campaign, creatorId)) });
  } catch (error) {
    return errorResponse(error, "invite creator");
  }
}
