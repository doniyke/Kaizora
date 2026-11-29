import { NextRequest, NextResponse } from "next/server";
import { requireAgencyAccount } from "@/lib/agency/access";
import { pickWinner } from "@/lib/enterprise/creativeTests";
import { clientErrorResponse, clientLimitedRefusal } from "@/lib/enterprise/http";

/** POST /api/agency/clients/:id/tests/:testId — { winner: variant id }: decide the test. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ clientId: string; testId: string }> }) {
  const auth = await requireAgencyAccount(req, "approve");
  if (!auth.ok) return auth.response;
  if (auth.actor.clientScope.limited) return clientLimitedRefusal();
  const { clientId, testId } = await params;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  try {
    return NextResponse.json(await pickWinner(auth.actor, clientId, testId, body.winner, req));
  } catch (error) {
    return clientErrorResponse(error, "pick the winner");
  }
}
