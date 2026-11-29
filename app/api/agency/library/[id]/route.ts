import { NextRequest, NextResponse } from "next/server";
import { isUuid, requireAgencyAccount } from "@/lib/agency/access";
import { assetsInClientScope } from "@/lib/agency/clientScope";
import { logActivity, requestIp } from "@/lib/enterprise/activity";
import { kickWorker } from "@/lib/agency/kick";
import {
  acknowledgeAudit,
  deleteLibraryAsset,
  getLibraryAsset,
  requestAnalysis,
  requestAudit,
  requestListing,
  setClientCampaign,
  setPrivacy,
  unlistAssets,
} from "@/lib/agency/library";

type Params = { params: Promise<{ id: string }> };

const notFound = () => NextResponse.json({ error: "Asset not found." }, { status: 404 });

/** GET /api/agency/library/:id — one asset with download URLs and audit history. */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!isUuid(id)) return notFound();
  if (auth.actor.clientScope.limited && !(await assetsInClientScope(auth.userId, auth.actor.clientScope, [id]))) return notFound();

  const detail = await getLibraryAsset(auth.userId, id);
  return detail ? NextResponse.json(detail) : notFound();
}

/**
 * POST /api/agency/library/:id — { action }:
 *   reanalyze   re-classify and re-score
 *   audit       run the audit agent on it now
 *   list        list it on the marketplace now (vault, privacy, rights and audit blocks still apply)
 *   unlist      take it off the marketplace (the listing is kept, hidden)
 *   private     client work: never listed, and unlisted if it is listed now
 *   listable    back to the normal auto-list rules
 *   acknowledge accept its audit flags so they stop needing attention
 *   set_project { client_name?, campaign_name? } — set them, or clear with ""
 */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!isUuid(id)) return notFound();
  if (auth.actor.clientScope.limited && !(await assetsInClientScope(auth.userId, auth.actor.clientScope, [id]))) return notFound();

  const body = await req.json().catch(() => ({}));
  const action = body.action ?? null;
  if (["list", "unlist", "set_project", "private", "listable"].includes(action)) {
    void logActivity(auth.userId, { id: auth.actor.userId, label: auth.actor.label }, {
      action: "library.changed",
      targetType: "file",
      targetId: id,
      detail: { summary: action === "set_project" ? `client ${body.client_name || "none"}, campaign ${body.campaign_name || "none"}` : String(action).replace("_", " ") },
      ip: requestIp(req),
    });
  }

  if (action === "list") {
    const outcome = await requestListing(auth.userId, id);
    if (!outcome.ok) {
      return outcome.reason === "not_found"
        ? notFound()
        : NextResponse.json({ error: outcome.error, code: "NOT_LISTABLE" }, { status: 409 });
    }
    kickWorker();
    return NextResponse.json({ ok: true, action });
  }
  if (action === "unlist") {
    const count = await unlistAssets(auth.userId, [id]);
    return count > 0
      ? NextResponse.json({ ok: true, action })
      : NextResponse.json({ error: "That file isn't listed." }, { status: 409 });
  }
  if (action === "set_project") {
    const count = await setClientCampaign(auth.userId, [id], { client: body.client_name, campaign: body.campaign_name });
    return count > 0 ? NextResponse.json({ ok: true, action }) : notFound();
  }
  if (action === "private" || action === "listable") {
    const count = await setPrivacy(auth.userId, [id], action === "private");
    if (count > 0 && action === "listable") kickWorker();
    return count > 0 ? NextResponse.json({ ok: true, action }) : notFound();
  }

  const handlers: Record<string, (owner: string, asset: string) => Promise<boolean>> = {
    reanalyze: requestAnalysis,
    audit: requestAudit,
    acknowledge: acknowledgeAudit,
  };
  const handler = handlers[action as string];
  if (!handler) return NextResponse.json({ error: "Unknown action." }, { status: 400 });

  const done = await handler(auth.userId, id);
  if (done && action !== "acknowledge") kickWorker();
  return done ? NextResponse.json({ ok: true, action }) : notFound();
}

/** DELETE /api/agency/library/:id — remove the asset and its stored files. */
export async function DELETE(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!isUuid(id)) return notFound();
  if (auth.actor.clientScope.limited && !(await assetsInClientScope(auth.userId, auth.actor.clientScope, [id]))) return notFound();

  const deleted = await deleteLibraryAsset(auth.userId, id);
  if (deleted) {
    await logActivity(auth.userId, { id: auth.actor.userId, label: auth.actor.label }, { action: "library.deleted", targetType: "file", targetId: id, ip: requestIp(req) });
  }
  return deleted ? NextResponse.json({ ok: true }) : notFound();
}
