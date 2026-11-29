import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { requireAgencyAccount } from "@/lib/agency/access";
import { logActivity, requestIp } from "@/lib/enterprise/activity";
import { byClient, normalizeRows, reportCsv, reportPeriod, sumRows } from "@/lib/enterprise/reportRules";

/**
 * GET /api/agency/reports?days=30 | ?from=&to= [&format=csv] — output, spend and turnaround per client and
 * campaign: library files, Studio results and credits, Decision Layer runs, Campaigns spend and deliveries,
 * approvals and client comments.
 */
export async function GET(req: NextRequest) {
  const auth = await requireAgencyAccount(req, "view");
  if (!auth.ok) return auth.response;
  const params = req.nextUrl.searchParams;
  const period = reportPeriod({ days: params.get("days"), from: params.get("from"), to: params.get("to") });
  if ("error" in period) return NextResponse.json({ error: period.error }, { status: 400 });

  const [report, credits] = await Promise.all([
    supabaseAdmin.rpc("enterprise_report", { p_owner: auth.userId, p_from: period.from.toISOString(), p_to: period.to.toISOString() }),
    supabaseAdmin.rpc("enterprise_credits_spent", { p_owner: auth.userId, p_from: period.from.toISOString(), p_to: period.to.toISOString() }),
  ]);
  if (report.error) return NextResponse.json({ error: report.error.message }, { status: 500 });
  const rows = normalizeRows((report.data ?? []) as Array<Record<string, unknown>>);

  if (params.get("format") === "csv") {
    await logActivity(auth.userId, { id: auth.actor.userId, label: auth.actor.label }, { action: "reports.exported", detail: { summary: `report ${period.from.toISOString().slice(0, 10)} to ${period.to.toISOString().slice(0, 10)}` }, ip: requestIp(req) });
    return new NextResponse(`﻿${reportCsv(rows)}`, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="kaizora-report-${period.from.toISOString().slice(0, 10)}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const totals = sumRows(rows, null);
  const creditsSpent = Number(credits.data ?? 0);
  return NextResponse.json({
    period: { from: period.from.toISOString(), to: period.to.toISOString() },
    totals,
    clients: byClient(rows),
    credits: {
      spent: creditsSpent,
      // Agent chat, Enhance and Studio tools are charged to the account, not a project: shown apart.
      not_tied_to_a_client: Math.max(0, creditsSpent - totals.studio_credits - totals.decision_credits),
    },
  });
}
