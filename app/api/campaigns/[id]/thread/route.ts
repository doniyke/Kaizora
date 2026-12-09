import { NextResponse } from "next/server";
import { loadOwnedCampaign } from "@/lib/campaigns/data";
import { errorResponse, notFound, readBody, requireUser, validId } from "@/lib/campaigns/http";
import { brandThread, postBrandMessage } from "@/lib/campaigns/thread";

type Params = { params: Promise<{ id: string }> };

/** GET /api/campaigns/:id/thread — the team's messages, the creator's, the client's notes, approvals and agent moves. */
export async function GET(req: Request, { params }: Params) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { id } = await params;
  if (!validId(id)) return notFound();
  try {
    const campaign = await loadOwnedCampaign(caller.userId, id);
    if (!campaign) return notFound("Campaign not found.");
    return NextResponse.json(await brandThread(campaign, { id: caller.personId, role: caller.role }));
  } catch (error) {
    return errorResponse(error, "load thread");
  }
}

/** POST /api/campaigns/:id/thread — { body, audience: "team" | "creator" }: write in the thread. */
export async function POST(req: Request, { params }: Params) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { id } = await params;
  if (!validId(id)) return notFound();
  try {
    const campaign = await loadOwnedCampaign(caller.userId, id);
    if (!campaign) return notFound("Campaign not found.");
    const person = { id: caller.personId, role: caller.role };
    await postBrandMessage(campaign, person, await readBody(req));
    return NextResponse.json(await brandThread(campaign, person));
  } catch (error) {
    return errorResponse(error, "post in thread");
  }
}
