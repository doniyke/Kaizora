import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { getAgentStats } from "@/lib/remix/agentStats";

/** GET /api/remix/agent-stats — the agent's real track record for the signed-in creator. */
export async function GET(req: NextRequest) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  try {
    return NextResponse.json({ success: true, stats: await getAgentStats(auth.userId) });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
