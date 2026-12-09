import { NextResponse } from "next/server";
import { errorResponse, notFound, requireUser, validId } from "@/lib/campaigns/http";
import { reuseView } from "@/lib/campaigns/history";

type Params = { params: Promise<{ id: string }> };

/** GET /api/campaigns/:id/reuse — what "Run it again" starts the new campaign form with. */
export async function GET(req: Request, { params }: Params) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { id } = await params;
  if (!validId(id)) return notFound();
  try {
    const view = await reuseView(caller.userId, id);
    if (!view) return notFound("Campaign not found.");
    return NextResponse.json(view);
  } catch (error) {
    return errorResponse(error, "campaign reuse");
  }
}
