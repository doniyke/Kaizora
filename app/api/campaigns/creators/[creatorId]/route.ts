import { NextResponse } from "next/server";
import { viewerTrust } from "@/lib/campaigns/creatorNetwork";
import { errorResponse, notFound, requireUser, validId } from "@/lib/campaigns/http";
import { creatorProfileView } from "@/lib/campaigns/views";

/**
 * GET /api/campaigns/creators/:creatorId — a creator's campaign profile: their
 * record on KAIZORA, level, and every brand review. Any signed-in account can
 * read it; rates and the creator's agent rules are never in it. `viewer`: whether they're on the
 * caller's team, and the caller's past work with them.
 */
export async function GET(req: Request, { params }: { params: Promise<{ creatorId: string }> }) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { creatorId } = await params;
  if (!validId(creatorId)) return notFound();
  try {
    const [view, viewer] = await Promise.all([creatorProfileView(creatorId), viewerTrust(caller.userId, creatorId)]);
    if (!view) return notFound("This creator doesn't have a campaign profile.");
    return NextResponse.json({ ...view, viewer });
  } catch (error) {
    return errorResponse(error, "load creator profile");
  }
}
