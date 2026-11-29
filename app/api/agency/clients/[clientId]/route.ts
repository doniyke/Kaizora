import { NextRequest, NextResponse } from "next/server";
import { requireAgencyAccount } from "@/lib/agency/access";
import { clientWorkspace, getClientRecord, removeClient, updateClient } from "@/lib/enterprise/clients";
import { clientAllowed, clientErrorResponse, clientLimitedRefusal, clientNotFound } from "@/lib/enterprise/http";
import { logActivity, requestIp } from "@/lib/enterprise/activity";
import { can } from "@/lib/enterprise/teamRules";

type Params = { params: Promise<{ clientId: string }> };

/** GET /api/agency/clients/:id?campaign= — the client's workspace, optionally one campaign of it. */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  const { clientId } = await params;
  try {
    const workspace = await clientWorkspace(auth.userId, clientId, { campaign: req.nextUrl.searchParams.get("campaign") });
    if (!workspace || !clientAllowed(auth.actor, workspace.client.name)) return clientNotFound();
    return NextResponse.json(workspace);
  } catch (error) {
    return clientErrorResponse(error, "load this client");
  }
}

/**
 * PATCH /api/agency/clients/:id — profile and brand kit fields; `name` renames the client everywhere,
 * and `merge: true` with another client's name merges this one into it.
 */
export async function PATCH(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  const { clientId } = await params;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  try {
    const client = await getClientRecord(auth.userId, clientId);
    if (!client || !clientAllowed(auth.actor, client.name)) return clientNotFound();
    // Renaming and merging change every file, link and key limit under the client: admins only.
    const renaming = typeof body.name === "string" && body.name.replace(/\s+/g, " ").trim() !== client.name;
    if (renaming && (!can(auth.actor.role, "manage") || auth.actor.clientScope.limited)) {
      return NextResponse.json({ error: "Only admins can rename or merge clients.", code: "ROLE_FORBIDDEN" }, { status: 403 });
    }
    const result = await updateClient(auth.userId, clientId, body && typeof body === "object" ? body : {});
    await logActivity(auth.userId, { id: auth.actor.userId, label: auth.actor.label }, {
      action: result.result === "merged" ? "clients.merged" : result.result === "renamed" ? "clients.renamed" : "clients.updated",
      targetType: "client",
      targetId: result.id,
      client: typeof body.name === "string" ? body.name : client.name,
      detail: { summary: result.result === "updated" ? client.name : `${client.name} → ${String(body.name)}` },
      ip: requestIp(req),
    });
    return NextResponse.json(result);
  } catch (error) {
    return clientErrorResponse(error, "save the client");
  }
}

/** DELETE /api/agency/clients/:id — remove the client; its work stays, filed under no client. */
export async function DELETE(req: NextRequest, { params }: Params) {
  // Removing a client un-files its work: admins only.
  const auth = await requireAgencyAccount(req, "manage");
  if (!auth.ok) return auth.response;
  if (auth.actor.clientScope.limited) return clientLimitedRefusal();
  const { clientId } = await params;
  try {
    const client = await getClientRecord(auth.userId, clientId);
    await removeClient(auth.userId, clientId);
    await logActivity(auth.userId, { id: auth.actor.userId, label: auth.actor.label }, { action: "clients.removed", targetType: "client", targetId: clientId, client: client?.name ?? null, detail: { summary: client?.name ?? "" }, ip: requestIp(req) });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return clientErrorResponse(error, "remove the client");
  }
}
