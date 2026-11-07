import { NextResponse } from "next/server";
import { errorResponse, requireUser } from "@/lib/campaigns/http";
import { creatorBriefsView } from "@/lib/campaigns/views";

/** GET /api/creator/briefs — quotes the creator's agent agreed, requests waiting on them, and their jobs. */
export async function GET(req: Request) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  try {
    return NextResponse.json(await creatorBriefsView(caller.userId));
  } catch (error) {
    return errorResponse(error, "load briefs");
  }
}
