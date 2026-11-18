import { NextResponse } from "next/server";
import { directoryView, teamView } from "@/lib/campaigns/creatorNetwork";
import { parseDirectoryFilters } from "@/lib/campaigns/directoryRules";
import { errorResponse, requireUser } from "@/lib/campaigns/http";

/**
 * GET /api/campaigns/creators — the creator directory: creators open to briefs, filtered by
 * ?q, niche, platform, makes, budget (dollars, one piece), level, rating, turnaround, sort, offset.
 * ?view=team — the caller's own creators instead ("My creators").
 * Cards only, as on a shortlist: rates and the creator's agent rules are never in it.
 */
export async function GET(req: Request) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const params = new URL(req.url).searchParams;
  try {
    if (params.get("view") === "team") return NextResponse.json(await teamView(caller.userId));
    return NextResponse.json(await directoryView(caller.userId, parseDirectoryFilters(params), Number(params.get("offset") ?? 0)));
  } catch (error) {
    return errorResponse(error, "creator directory");
  }
}
