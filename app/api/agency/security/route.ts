import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { requireAgencyAccount } from "@/lib/agency/access";
import { logActivity, requestIp } from "@/lib/enterprise/activity";
import { securitySummary } from "@/lib/enterprise/security";
import { cleanDomain, sessionClaims } from "@/lib/enterprise/teamRules";

/** GET /api/agency/security — sign-in policies, company SSO, invite domains and the security summary. */
export async function GET(req: NextRequest) {
  const auth = await requireAgencyAccount(req, "view");
  if (!auth.ok) return auth.response;
  const [{ data: sso }, { data: domains }, summary, { count: members }] = await Promise.all([
    supabaseAdmin.from("enterprise_sso").select("status, metadata_url, jit_role, created_at, activated_at").eq("owner_id", auth.userId).maybeSingle(),
    supabaseAdmin.from("enterprise_sso_domains").select("domain").eq("owner_id", auth.userId),
    securitySummary(auth.userId),
    supabaseAdmin.from("enterprise_members").select("id", { count: "exact", head: true }).eq("owner_id", auth.userId).eq("status", "active"),
  ]);
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? null;
  return NextResponse.json({
    policies: {
      require_mfa: auth.account.require_mfa,
      sso_required: auth.account.sso_required,
      invite_domains: auth.account.invite_domains ?? [],
    },
    sso: sso ? { ...sso, domains: (domains ?? []).map((d) => d.domain) } : null,
    session: sessionClaims(token),
    summary,
    members: members ?? 0,
    role: auth.actor.role,
  });
}

/**
 * PATCH /api/agency/security — { require_mfa?, sso_required?, invite_domains? } (admins). Two-step sign-in
 * can only be required from a session that has passed it, and SSO only once it's active, so nobody
 * locks the workspace out by mistake.
 */
export async function PATCH(req: NextRequest) {
  const auth = await requireAgencyAccount(req, "manage");
  if (!auth.ok) return auth.response;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? null;
  const updates: Record<string, unknown> = {};

  if (typeof body.require_mfa === "boolean") {
    if (body.require_mfa && sessionClaims(token).aal !== "aal2") {
      return NextResponse.json({ error: "Set up two-step sign-in for yourself and verify it first, so you aren't locked out.", code: "MFA_FIRST" }, { status: 409 });
    }
    updates.require_mfa = body.require_mfa;
  }
  if (typeof body.sso_required === "boolean") {
    if (body.sso_required) {
      const { data: sso } = await supabaseAdmin.from("enterprise_sso").select("status").eq("owner_id", auth.userId).maybeSingle();
      if (sso?.status !== "active") return NextResponse.json({ error: "Company sign-in (SSO) has to be set up before it can be required." }, { status: 409 });
    }
    updates.sso_required = body.sso_required;
  }
  if (body.invite_domains !== undefined) {
    if (!Array.isArray(body.invite_domains)) return NextResponse.json({ error: "Domains must be a list." }, { status: 400 });
    const domains: string[] = [];
    for (const raw of body.invite_domains) {
      if (typeof raw === "string" && !raw.trim()) continue;
      const domain = cleanDomain(raw);
      if (!domain) return NextResponse.json({ error: `Not a domain: ${String(raw).slice(0, 60)}` }, { status: 400 });
      if (!domains.includes(domain)) domains.push(domain);
    }
    if (domains.length > 10) return NextResponse.json({ error: "Up to 10 domains." }, { status: 400 });
    updates.invite_domains = domains;
  }
  if (Object.keys(updates).length === 0) return NextResponse.json({ ok: true });

  const { error } = await supabaseAdmin.from("agency_accounts").update(updates).eq("user_id", auth.userId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  await logActivity(auth.userId, { id: auth.actor.userId, label: auth.actor.label }, {
    action: "security.policy_changed",
    detail: {
      summary: Object.entries(updates)
        .map(([k, v]) => `${k.replace(/_/g, " ")}: ${Array.isArray(v) ? v.join(", ") || "any" : v ? "on" : "off"}`)
        .join("; "),
      changes: updates,
    },
    ip: requestIp(req),
  });
  return NextResponse.json({ ok: true, policies: updates });
}
