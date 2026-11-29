import { NextRequest, NextResponse } from "next/server";
import { requireAgencyAccount } from "@/lib/agency/access";
import { createClientProject } from "@/lib/enterprise/clients";
import { clientErrorResponse, clientLimitedRefusal } from "@/lib/enterprise/http";

type Params = { params: Promise<{ clientId: string }> };

/** POST /api/agency/clients/:id/projects — { title?, campaign? }: a Remix Studio project for this client. */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  if (auth.actor.clientScope.limited) return clientLimitedRefusal();
  const { clientId } = await params;
  const body = await req.json().catch(() => ({}));
  try {
    return NextResponse.json({ project: await createClientProject(auth.userId, clientId, body ?? {}) }, { status: 201 });
  } catch (error) {
    return clientErrorResponse(error, "start the project");
  }
}
