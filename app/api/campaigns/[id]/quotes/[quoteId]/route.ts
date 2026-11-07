import { NextResponse } from "next/server";
import { loadOwnedCampaign } from "@/lib/campaigns/data";
import { brandQuoteAction, type BrandQuoteAction } from "@/lib/campaigns/hiring";
import { badRequest, errorResponse, notFound, readBody, requireUser, validId } from "@/lib/campaigns/http";

const ACTIONS = new Set<BrandQuoteAction>(["hire", "request", "cancel_request", "raise"]);

/**
 * POST /api/campaigns/:id/quotes/:quoteId — { action: hire | request | cancel_request | raise }
 * "hire" answers with a Stripe client secret to pay with.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string; quoteId: string }> }) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { id, quoteId } = await params;
  if (!validId(id) || !validId(quoteId)) return notFound();
  const { action } = await readBody(req);
  if (typeof action !== "string" || !ACTIONS.has(action as BrandQuoteAction)) return badRequest("Unknown action.");
  try {
    const campaign = await loadOwnedCampaign(caller.userId, id);
    if (!campaign) return notFound("Campaign not found.");
    return NextResponse.json(await brandQuoteAction(campaign, quoteId, action as BrandQuoteAction, caller.email));
  } catch (error) {
    return errorResponse(error, `quote action ${action}`);
  }
}
