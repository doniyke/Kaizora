import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { requireAgencyAccount } from "@/lib/agency/access";
import { activityCsv, isActivityGroup, type ActivityRow } from "@/lib/enterprise/activityRules";
import { logActivity, requestIp } from "@/lib/enterprise/activity";

const PAGE = 100;

/**
 * GET /api/agency/activity?group=&actor=&client=&from=&to=&before=&format=csv — who did what, newest
 * first (admins). `before` is the id of the last row seen; CSV exports up to 10,000 rows of the filter.
 */
export async function GET(req: NextRequest) {
  const auth = await requireAgencyAccount(req, "manage");
  if (!auth.ok) return auth.response;
  const params = req.nextUrl.searchParams;
  const csv = params.get("format") === "csv";

  let query = supabaseAdmin
    .from("enterprise_audit_log")
    .select("id, actor_id, actor_label, action, target_type, target_id, client_name, detail, created_at")
    .eq("owner_id", auth.userId)
    .order("id", { ascending: false })
    .limit(csv ? 10_000 : PAGE + 1);
  const group = params.get("group");
  if (isActivityGroup(group)) query = query.like("action", `${group}.%`);
  const actor = params.get("actor");
  if (actor && /^[0-9a-f-]{36}$/i.test(actor)) query = query.eq("actor_id", actor);
  const client = params.get("client");
  if (client) query = query.eq("client_name", client);
  const from = params.get("from");
  if (from && !Number.isNaN(Date.parse(from))) query = query.gte("created_at", new Date(from).toISOString());
  const to = params.get("to");
  if (to && !Number.isNaN(Date.parse(to))) query = query.lte("created_at", new Date(to).toISOString());
  const before = Number(params.get("before"));
  if (!csv && Number.isFinite(before) && before > 0) query = query.lt("id", before);

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const rows = (data ?? []) as ActivityRow[];

  if (csv) {
    await logActivity(auth.userId, { id: auth.actor.userId, label: auth.actor.label }, { action: "reports.exported", detail: { summary: `activity log (${rows.length} rows)` }, ip: requestIp(req) });
    return new NextResponse(`﻿${activityCsv(rows)}`, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="kaizora-activity-${new Date().toISOString().slice(0, 10)}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  }
  const more = rows.length > PAGE;
  return NextResponse.json({ rows: rows.slice(0, PAGE), next: more ? rows[PAGE - 1].id : null });
}
