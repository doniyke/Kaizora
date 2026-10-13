import { NextRequest, NextResponse } from "next/server";
import { requireAgencyAccount } from "@/lib/agency/access";
import { auditReport } from "@/lib/agency/library";

/** GET /api/agency/audit?days=30 — the audit report dashboard's data. */
export async function GET(req: NextRequest) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  const days = Number(new URL(req.url).searchParams.get("days") ?? 30);
  return NextResponse.json(await auditReport(auth.userId, { days: Number.isFinite(days) ? days : 30 }));
}
