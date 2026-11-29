import { NextRequest, NextResponse } from "next/server";
import { requireAgencyAccount } from "@/lib/agency/access";
import { createClient, listClients } from "@/lib/enterprise/clients";
import { clientAllowed, clientErrorResponse, clientLimitedRefusal } from "@/lib/enterprise/http";
import { logActivity, requestIp } from "@/lib/enterprise/activity";

/** GET /api/agency/clients — every client and brand, with its files, projects, campaigns, runs and links. */
export async function GET(req: NextRequest) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  try {
    const clients = await listClients(auth.userId);
    return NextResponse.json({ clients: clients.filter((c) => clientAllowed(auth.actor, c.name)) });
  } catch (error) {
    return clientErrorResponse(error, "load your clients");
  }
}

/** POST /api/agency/clients — { name, website?, industry?, description?, audience?, voice?, colors?, fonts?, guidelines? } */
export async function POST(req: NextRequest) {
  // Adding a client is for teammates with every client.
  const auth = await requireAgencyAccount(req);
  if (auth.ok && auth.actor.clientScope.limited) return clientLimitedRefusal();
  if (!auth.ok) return auth.response;
  const body = await req.json().catch(() => ({}));
  try {
    const client = await createClient(auth.userId, body && typeof body === "object" ? body : {});
    await logActivity(auth.userId, { id: auth.actor.userId, label: auth.actor.label }, { action: "clients.created", targetType: "client", targetId: client.id, client: client.name, detail: { summary: client.name }, ip: requestIp(req) });
    return NextResponse.json({ client: { id: client.id, name: client.name } }, { status: 201 });
  } catch (error) {
    return clientErrorResponse(error, "create the client");
  }
}
