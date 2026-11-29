import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { requireSuperadmin } from "@/lib/superadminServer";
import { isUuid } from "@/lib/agency/access";
import { logActivity } from "@/lib/enterprise/activity";

function projectRef(): string | null {
  try {
    return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").host.split(".")[0] || null;
  } catch {
    return null;
  }
}

/** GET /api/admin/enterprise/sso — every workspace's SSO request and status. */
export async function GET(req: NextRequest) {
  const refused = await requireSuperadmin(req);
  if (refused) return refused;
  const [{ data: rows }, { data: domains }, { data: orgs }] = await Promise.all([
    supabaseAdmin.from("enterprise_sso").select("owner_id, metadata_url, provider_id, status, jit_role, created_at, activated_at").order("created_at", { ascending: false }),
    supabaseAdmin.from("enterprise_sso_domains").select("domain, owner_id"),
    supabaseAdmin.from("agency_accounts").select("user_id, organization_name"),
  ]);
  return NextResponse.json({
    automatic: Boolean(process.env.SUPABASE_ACCESS_TOKEN && projectRef()),
    requests: (rows ?? []).map((r) => ({
      ...r,
      organization: orgs?.find((o) => o.user_id === r.owner_id)?.organization_name ?? null,
      domains: (domains ?? []).filter((d) => d.owner_id === r.owner_id).map((d) => d.domain),
    })),
  });
}

/**
 * POST /api/admin/enterprise/sso — { owner_id, action: activate | disable, provider_id? }. Activating
 * creates the SAML provider in Supabase Auth through the Management API when SUPABASE_ACCESS_TOKEN is set;
 * otherwise run `supabase sso add --type saml --metadata-url <url> --domains <d1,d2>` and pass its id.
 */
export async function POST(req: NextRequest) {
  const refused = await requireSuperadmin(req);
  if (refused) return refused;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const ownerId = typeof body.owner_id === "string" && isUuid(body.owner_id) ? body.owner_id : null;
  if (!ownerId) return NextResponse.json({ error: "Choose a workspace." }, { status: 400 });
  const { data: sso } = await supabaseAdmin.from("enterprise_sso").select("metadata_url, provider_id, status").eq("owner_id", ownerId).maybeSingle();
  if (!sso) return NextResponse.json({ error: "That workspace hasn't asked for SSO." }, { status: 404 });

  if (body.action === "disable") {
    await supabaseAdmin.from("enterprise_sso").update({ status: "disabled" }).eq("owner_id", ownerId);
    await supabaseAdmin.from("agency_accounts").update({ sso_required: false }).eq("user_id", ownerId);
    await logActivity(ownerId, { id: null, label: "KAIZORA" }, { action: "security.sso_changed", detail: { summary: "Company sign-in switched off by KAIZORA" } });
    return NextResponse.json({ ok: true });
  }

  let providerId = typeof body.provider_id === "string" && body.provider_id.trim() ? body.provider_id.trim() : null;
  if (!providerId) {
    const token = process.env.SUPABASE_ACCESS_TOKEN;
    const ref = projectRef();
    if (!token || !ref) return NextResponse.json({ error: "Set SUPABASE_ACCESS_TOKEN, or run `supabase sso add` and paste the provider id." }, { status: 409 });
    const { data: domains } = await supabaseAdmin.from("enterprise_sso_domains").select("domain").eq("owner_id", ownerId);
    const response = await fetch(`https://api.supabase.com/v1/projects/${ref}/config/auth/sso/providers`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ type: "saml", metadata_url: sso.metadata_url, domains: (domains ?? []).map((d) => d.domain) }),
    });
    const created = (await response.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!response.ok || !created.id) {
      return NextResponse.json({ error: `Supabase refused it: ${created.message ?? response.status}` }, { status: 502 });
    }
    providerId = created.id;
  }
  await supabaseAdmin.from("enterprise_sso").update({ provider_id: providerId, status: "active", activated_at: new Date().toISOString() }).eq("owner_id", ownerId);
  await logActivity(ownerId, { id: null, label: "KAIZORA" }, { action: "security.sso_changed", detail: { summary: "Company sign-in is active" } });
  return NextResponse.json({ ok: true, provider_id: providerId });
}
