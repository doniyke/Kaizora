import { NextRequest, NextResponse } from "next/server";
import { requireAgencyAccount } from "@/lib/agency/access";
import { createTest, listTests } from "@/lib/enterprise/creativeTests";
import { clientErrorResponse, clientLimitedRefusal } from "@/lib/enterprise/http";

type Params = { params: Promise<{ clientId: string }> };

/** GET /api/agency/clients/:id/tests — the client's creative tests with each version's number, and posts to test. */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req, "view");
  if (!auth.ok) return auth.response;
  if (auth.actor.clientScope.limited) return clientLimitedRefusal();
  const { clientId } = await params;
  try {
    return NextResponse.json(await listTests(auth.userId, clientId));
  } catch (error) {
    return clientErrorResponse(error, "load the tests");
  }
}

/** POST /api/agency/clients/:id/tests — { name, metric, campaign?, variants }. */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req, "edit");
  if (!auth.ok) return auth.response;
  if (auth.actor.clientScope.limited) return clientLimitedRefusal();
  const { clientId } = await params;
  try {
    return NextResponse.json(await createTest(auth.actor, clientId, await req.json().catch(() => ({})), req), { status: 201 });
  } catch (error) {
    return clientErrorResponse(error, "create the test");
  }
}
