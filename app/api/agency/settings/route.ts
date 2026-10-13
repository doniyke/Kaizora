import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { AGENCY_ACCOUNT_COLUMNS, requireAgencyAccount } from "@/lib/agency/access";

/** PATCH /api/agency/settings — auto-list and audit settings for this account. */
export async function PATCH(req: NextRequest) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => ({}));
  const updates: Record<string, unknown> = {};

  if (typeof body.auto_list_enabled === "boolean") updates.auto_list_enabled = body.auto_list_enabled;
  if (body.auto_list_threshold !== undefined) {
    const threshold = Math.trunc(Number(body.auto_list_threshold));
    // Below 50 the Decision Layer itself says "not market ready".
    if (!Number.isFinite(threshold) || threshold < 50 || threshold > 100) {
      return NextResponse.json({ error: "The auto-list threshold must be between 50 and 100." }, { status: 400 });
    }
    updates.auto_list_threshold = threshold;
  }
  if (body.audit_interval_hours !== undefined) {
    const hours = Math.trunc(Number(body.audit_interval_hours));
    if (!Number.isFinite(hours) || hours < 1 || hours > 720) {
      return NextResponse.json({ error: "The audit interval must be between 1 and 720 hours." }, { status: 400 });
    }
    updates.audit_interval_hours = hours;
  }
  if (typeof body.organization_name === "string") {
    updates.organization_name = body.organization_name.trim().slice(0, 160) || null;
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ account: auth.account });
  }

  const { data, error } = await supabaseAdmin
    .from("agency_accounts")
    .update(updates)
    .eq("user_id", auth.userId)
    .select(AGENCY_ACCOUNT_COLUMNS)
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ account: data });
}
