import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { requireAgencyAccount } from "@/lib/agency/access";
import { logActivity, requestIp } from "@/lib/enterprise/activity";
import { PUBLIC_EMAIL_DOMAINS, cleanDomain } from "@/lib/enterprise/teamRules";

/**
 * PUT /api/agency/security/sso — { domains, metadata_url, jit_role? } (admins): ask for company sign-in.
 * KAIZORA sets it up with the identity provider's SAML metadata, then it shows as active. A domain can
 * belong to one workspace only.
 */
export async function PUT(req: NextRequest) {
  const auth = await requireAgencyAccount(req, "manage");
  if (!auth.ok) return auth.response;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

  const domains: string[] = [];
  for (const raw of Array.isArray(body.domains) ? body.domains : []) {
    if (typeof raw === "string" && !raw.trim()) continue;
    const domain = cleanDomain(raw);
    if (!domain) return NextResponse.json({ error: `Not a domain: ${String(raw).slice(0, 60)}` }, { status: 400 });
    if (PUBLIC_EMAIL_DOMAINS.has(domain)) return NextResponse.json({ error: `${domain} is a public email service, not your company's domain.` }, { status: 400 });
    if (!domains.includes(domain)) domains.push(domain);
  }
  if (domains.length === 0 || domains.length > 10) return NextResponse.json({ error: "Add your company's email domains (1 to 10)." }, { status: 400 });
  const metadataUrl = typeof body.metadata_url === "string" ? body.metadata_url.trim() : "";
  if (!/^https:\/\/[^\s]+$/.test(metadataUrl) || metadataUrl.length > 1000) {
    return NextResponse.json({ error: "Paste your identity provider's SAML metadata URL (https://…)." }, { status: 400 });
  }
  const jitRole = body.jit_role === "producer" || body.jit_role === "reviewer" || body.jit_role === "viewer" ? body.jit_role : null;

  const { data: taken } = await supabaseAdmin.from("enterprise_sso_domains").select("domain, owner_id").in("domain", domains);
  const elsewhere = (taken ?? []).filter((d) => d.owner_id !== auth.userId).map((d) => d.domain);
  if (elsewhere.length) return NextResponse.json({ error: `Already used by another workspace: ${elsewhere.join(", ")}. Contact KAIZORA.` }, { status: 409 });

  const { data: existing } = await supabaseAdmin.from("enterprise_sso").select("status, metadata_url").eq("owner_id", auth.userId).maybeSingle();
  // A new metadata URL on an active setup goes back to KAIZORA to apply.
  const status = existing?.status === "active" && existing.metadata_url === metadataUrl ? "active" : "requested";
  const { error } = await supabaseAdmin.from("enterprise_sso").upsert({
    owner_id: auth.userId,
    metadata_url: metadataUrl,
    jit_role: jitRole,
    status,
    requested_by: auth.actor.userId,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  await supabaseAdmin.from("enterprise_sso_domains").delete().eq("owner_id", auth.userId).not("domain", "in", `(${domains.map((d) => `"${d}"`).join(",")})`);
  const { error: domainError } = await supabaseAdmin.from("enterprise_sso_domains").upsert(domains.map((domain) => ({ domain, owner_id: auth.userId })));
  if (domainError) return NextResponse.json({ error: domainError.message }, { status: 500 });

  await logActivity(auth.userId, { id: auth.actor.userId, label: auth.actor.label }, {
    action: status === "requested" ? "security.sso_requested" : "security.sso_changed",
    detail: { summary: `${domains.join(", ")}${jitRole ? `, new people join as ${jitRole}` : ", invite only"}` },
    ip: requestIp(req),
  });
  return NextResponse.json({ ok: true, status });
}
