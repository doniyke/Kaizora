import { NextRequest, NextResponse } from "next/server";
import { requireAgencyAccount } from "@/lib/agency/access";
import { listClientCampaigns } from "@/lib/agency/library";

/** GET /api/agency/library/clients — each client and campaign in the library, with file counts. */
export async function GET(req: NextRequest) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  try {
    const clients = await listClientCampaigns(auth.userId);
    const scope = auth.actor.clientScope;
    return NextResponse.json({ clients: scope.limited ? clients.filter((c) => c.client && scope.clients.includes(c.client)) : clients });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}
