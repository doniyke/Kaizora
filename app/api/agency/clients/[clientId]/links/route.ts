import { NextRequest, NextResponse } from "next/server";
import { requireAgencyAccount } from "@/lib/agency/access";
import { createClientCollection, getClientRecord } from "@/lib/enterprise/clients";
import { clientAllowed, clientErrorResponse, clientNotFound } from "@/lib/enterprise/http";

type Params = { params: Promise<{ clientId: string }> };

/** POST /api/agency/clients/:id/links — { name? }: a client-link collection for this client. */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  const { clientId } = await params;
  const body = await req.json().catch(() => ({}));
  try {
    const client = await getClientRecord(auth.userId, clientId);
    if (!client || !clientAllowed(auth.actor, client.name)) return clientNotFound();
    return NextResponse.json({ collection: await createClientCollection(auth.userId, clientId, body ?? {}) }, { status: 201 });
  } catch (error) {
    return clientErrorResponse(error, "create the client link");
  }
}
