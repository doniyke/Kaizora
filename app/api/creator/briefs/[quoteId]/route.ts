import { NextResponse } from "next/server";
import { creatorQuoteAction, type CreatorQuoteAction } from "@/lib/campaigns/hiring";
import { badRequest, errorResponse, notFound, readBody, requireUser, text, validId } from "@/lib/campaigns/http";

/** POST /api/creator/briefs/:quoteId — { action: confirm | decline, reason? } */
export async function POST(req: Request, { params }: { params: Promise<{ quoteId: string }> }) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { quoteId } = await params;
  if (!validId(quoteId)) return notFound();
  const body = await readBody(req);
  if (body.action !== "confirm" && body.action !== "decline") return badRequest("Confirm or decline.");
  try {
    return NextResponse.json(
      await creatorQuoteAction(caller.userId, quoteId, body.action as CreatorQuoteAction, text(body.reason, 300)),
    );
  } catch (error) {
    return errorResponse(error, "creator quote action");
  }
}
