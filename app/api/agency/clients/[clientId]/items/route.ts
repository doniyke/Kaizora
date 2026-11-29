import { NextRequest, NextResponse } from "next/server";
import { requireAgencyAccount } from "@/lib/agency/access";
import { fileUnderClient, getClientRecord, unfiledItems } from "@/lib/enterprise/clients";
import { cleanAssign, isAssignKind } from "@/lib/enterprise/clientRules";
import { clientErrorResponse, clientLimitedRefusal, clientNotFound } from "@/lib/enterprise/http";
import { logActivity, requestIp } from "@/lib/enterprise/activity";

type Params = { params: Promise<{ clientId: string }> };

/** GET /api/agency/clients/:id/items?kind=projects|decisions|links — work filed under no client yet. */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  // The unfiled list spans every client: not for someone limited to some.
  if (auth.actor.clientScope.limited) return clientLimitedRefusal();
  const { clientId } = await params;
  const kind = req.nextUrl.searchParams.get("kind");
  if (!isAssignKind(kind) || kind === "files") {
    return NextResponse.json({ error: "Choose projects, decisions or links." }, { status: 400 });
  }
  try {
    if (!(await getClientRecord(auth.userId, clientId))) return clientNotFound();
    return NextResponse.json({ items: await unfiledItems(auth.userId, kind) });
  } catch (error) {
    return clientErrorResponse(error, "load your work");
  }
}

async function file(req: NextRequest, { params }: Params, remove: boolean) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  if (auth.actor.clientScope.limited) return clientLimitedRefusal();
  const { clientId } = await params;
  const request = cleanAssign(await req.json().catch(() => ({})));
  if (!request.ok) return NextResponse.json({ error: request.error }, { status: 400 });
  try {
    const changed = await fileUnderClient(auth.userId, clientId, request, remove);
    await logActivity(auth.userId, { id: auth.actor.userId, label: auth.actor.label }, {
      action: remove ? "clients.unfiled" : "clients.filed",
      targetType: "client",
      targetId: clientId,
      detail: { summary: `${changed} ${request.kind}`, ids: request.ids.slice(0, 50) },
      ip: requestIp(req),
    });
    return NextResponse.json({ changed });
  } catch (error) {
    return clientErrorResponse(error, remove ? "take that out of the client" : "file that under the client");
  }
}

/** POST /api/agency/clients/:id/items — { kind, ids, campaign? }: file the account's own items under this client. */
export function POST(req: NextRequest, ctx: Params) {
  return file(req, ctx, false);
}

/** DELETE /api/agency/clients/:id/items — { kind, ids }: take items out of this client (they're kept). */
export function DELETE(req: NextRequest, ctx: Params) {
  return file(req, ctx, true);
}
