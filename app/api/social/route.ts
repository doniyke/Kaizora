import { NextResponse } from "next/server";
import { errorResponse, requireUser } from "@/lib/campaigns/http";
import { connectionView, listConnections, socialAvailability } from "@/lib/campaigns/social";

/** GET /api/social — the brand's connected accounts, and which platforms KAIZORA can post to. */
export async function GET(req: Request) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  try {
    const connections = await listConnections(caller.userId);
    return NextResponse.json({ connections: connections.map(connectionView), available: socialAvailability() });
  } catch (error) {
    return errorResponse(error, "list social accounts");
  }
}
