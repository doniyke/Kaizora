import { NextRequest, NextResponse } from "next/server";
import { requireAgencyAccount } from "@/lib/agency/access";
import { agentsOverview } from "@/lib/agency/agents";

/** GET /api/agency/agents — each agent's status, what's running, and recent activity. */
export async function GET(req: NextRequest) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  return NextResponse.json(await agentsOverview(auth.userId));
}
