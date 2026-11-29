import { NextRequest, NextResponse } from "next/server";
import { assetsInClientScope } from "@/lib/agency/clientScope";
import { logActivity, requestIp } from "@/lib/enterprise/activity";
import { isUuid, requireAgencyAccount } from "@/lib/agency/access";
import { kickWorker } from "@/lib/agency/kick";
import { BULK_ACTIONS, BULK_LIMIT, bulkAction, setClientCampaign, type BulkAction } from "@/lib/agency/library";

/**
 * POST /api/agency/library/bulk — { action, ids }, up to 500 files:
 *   private | listable   mark them client-only, or back to the normal rules
 *   list | unlist        put them on, or take them off, the marketplace
 *   reanalyze            re-classify and re-score
 *   delete               remove them and their stored files
 *   set_project          { client_name?, campaign_name? } — set, or clear with ""
 */
export async function POST(req: NextRequest) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => ({}));
  const action = body.action as BulkAction | "set_project";
  if (action !== "set_project" && !BULK_ACTIONS.includes(action)) {
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  }
  const ids = Array.isArray(body.ids) ? (body.ids as unknown[]).filter((id): id is string => isUuid(id as string)) : [];
  if (ids.length === 0) return NextResponse.json({ error: "Choose some files first." }, { status: 400 });
  if (ids.length > BULK_LIMIT) {
    return NextResponse.json({ error: `Choose up to ${BULK_LIMIT} files at a time.` }, { status: 400 });
  }

  // A client-limited teammate acts on their clients' files only, and can't move files out of them.
  if (auth.actor.clientScope.limited) {
    const scope = auth.actor.clientScope;
    if (!(await assetsInClientScope(auth.userId, scope, ids))) {
      return NextResponse.json({ error: "Some of these files aren't in your clients.", code: "CLIENT_LIMITED" }, { status: 403 });
    }
    if (action === "set_project" && (typeof body.client_name !== "string" || !scope.clients.includes(body.client_name.trim()))) {
      return NextResponse.json({ error: "Choose one of your clients.", code: "CLIENT_LIMITED" }, { status: 403 });
    }
  }
  void logActivity(auth.userId, { id: auth.actor.userId, label: auth.actor.label }, {
    action: "library.bulk",
    client: typeof body.client_name === "string" ? body.client_name : null,
    detail: { summary: `${action === "set_project" ? "set client and campaign" : String(action)} on ${ids.length} files`, ids: ids.slice(0, 50) },
    ip: requestIp(req),
  });

  if (action === "set_project") {
    try {
      const done = await setClientCampaign(auth.userId, ids, { client: body.client_name, campaign: body.campaign_name });
      return NextResponse.json({ done, skipped: ids.length - done, reasons: [] });
    } catch (error) {
      return NextResponse.json({ error: (error as Error).message }, { status: 500 });
    }
  }

  try {
    const result = await bulkAction(auth.userId, action, ids);
    if (result.done > 0 && (action === "list" || action === "reanalyze" || action === "listable")) kickWorker();
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}
