import { NextResponse } from "next/server";
import { errorResponse, notFound, requireUser, validId } from "@/lib/campaigns/http";
import { creatorProfileView } from "@/lib/campaigns/views";

/**
 * GET /api/campaigns/creators/:creatorId — a creator's campaign profile: their
 * record on KAIZORA, level, and every brand review. Any signed-in account can
 * read it; rates and the creator's agent rules are never in it.
 */
export async function GET(req: Request, { params }: { params: Promise<{ creatorId: string }> }) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { creatorId } = await params;
  if (!validId(creatorId)) return notFound();
  try {
    const view = await creatorProfileView(creatorId);
    if (!view) return notFound("This creator doesn't have a campaign profile.");
    return NextResponse.json(view);
  } catch (error) {
    return errorResponse(error, "load creator profile");
  }
}
