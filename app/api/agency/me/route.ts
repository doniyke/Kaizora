import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { loadAgencyAccount } from "@/lib/agency/access";
import { dropboxConfigured } from "@/lib/agency/connectors/dropbox";
import { googleDriveConfigured } from "@/lib/agency/connectors/googleDrive";
import { logActivity } from "@/lib/enterprise/activity";
import { WORKSPACE_HEADER, policyRefusal, resolveWorkspace, sessionUser, type SessionUser } from "@/lib/enterprise/workspace";
import { emailDomain, sessionClaims } from "@/lib/enterprise/teamRules";

/** The latest enterprise inquiry from this person, matched by account or email. */
async function latestRequest(userId: string, email: string | null) {
  const byUser = await supabaseAdmin
    .from("enterprise_leads")
    .select("company, status, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (byUser.data) return byUser.data;
  if (!email) return null;
  const byEmail = await supabaseAdmin
    .from("enterprise_leads")
    .select("company, status, created_at")
    .ilike("email", email.replace(/[\\%_]/g, (char) => `\\${char}`))
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return byEmail.data ?? null;
}

/**
 * Someone from a company with active SSO, signed in through it, joins its workspace with the role the
 * company chose (just-in-time). Only for an SSO session: the identity provider vouches for the person.
 */
async function joinThroughSso(user: SessionUser): Promise<void> {
  if (!user.email || !sessionClaims(user.token).methods.includes("sso/saml")) return;
  const { data: domain } = await supabaseAdmin
    .from("enterprise_sso_domains")
    .select("owner_id")
    .eq("domain", emailDomain(user.email))
    .maybeSingle();
  if (!domain) return;
  const { data: sso } = await supabaseAdmin
    .from("enterprise_sso")
    .select("status, jit_role")
    .eq("owner_id", domain.owner_id)
    .maybeSingle();
  if (!sso || sso.status !== "active" || !sso.jit_role || domain.owner_id === user.id) return;
  const { data: existing } = await supabaseAdmin
    .from("enterprise_members")
    .select("id, status")
    .eq("owner_id", domain.owner_id)
    .eq("email", user.email.toLowerCase())
    .maybeSingle();
  if (existing?.status === "removed" || existing?.status === "active") return;
  const now = new Date().toISOString();
  const row = { user_id: user.id, status: "active", accepted_at: now, joined_via: "sso", invite_token_hash: null };
  const { error } = existing
    ? await supabaseAdmin.from("enterprise_members").update(row).eq("id", existing.id)
    : await supabaseAdmin
        .from("enterprise_members")
        .insert({ ...row, owner_id: domain.owner_id, email: user.email.toLowerCase(), role: sso.jit_role });
  if (!error) {
    await logActivity(domain.owner_id, { id: user.id, label: user.email }, { action: "access.joined", detail: { summary: `${user.email} through company sign-in` } });
  }
}

/**
 * GET /api/agency/me — the workspaces this person can work in (their own agency account and the ones
 * they're a member of), invites waiting for them, and the current workspace with their role. Answers 200
 * either way so the UI can show "request access", an invite, or a sign-in step instead of an error.
 */
export async function GET(req: NextRequest) {
  const user = await sessionUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await joinThroughSso(user).catch((error) => console.warn("[agency/me] SSO join", (error as Error).message));

  const [own, { data: memberships }, { data: invites }] = await Promise.all([
    loadAgencyAccount(user.id),
    supabaseAdmin.from("enterprise_members").select("owner_id, role, client_names").eq("user_id", user.id).eq("status", "active"),
    user.email
      ? supabaseAdmin
          .from("enterprise_members")
          .select("id, owner_id, role, invite_expires_at")
          .eq("email", user.email.toLowerCase())
          .eq("status", "invited")
          .gt("invite_expires_at", new Date().toISOString())
      : Promise.resolve({ data: [] as Array<{ id: string; owner_id: string; role: string; invite_expires_at: string }> }),
  ]);

  const ownerIds = Array.from(new Set([...(memberships ?? []).map((m) => m.owner_id), ...(invites ?? []).map((i) => i.owner_id)]));
  const { data: orgs } = ownerIds.length
    ? await supabaseAdmin.from("agency_accounts").select("user_id, organization_name, status").in("user_id", ownerIds)
    : { data: [] as Array<{ user_id: string; organization_name: string | null; status: string }> };
  const orgName = (id: string) => orgs?.find((o) => o.user_id === id)?.organization_name || "Enterprise workspace";
  const orgActive = (id: string) => orgs?.find((o) => o.user_id === id)?.status === "active";

  const workspaces = [
    ...(own && own.status === "active" ? [{ owner_id: user.id, name: own.organization_name || "Your workspace", role: "owner", own: true }] : []),
    ...(memberships ?? [])
      .filter((m) => orgActive(m.owner_id))
      .map((m) => ({ owner_id: m.owner_id, name: orgName(m.owner_id), role: m.role, own: false })),
  ];

  const resolved = await resolveWorkspace(user, req.headers.get(WORKSPACE_HEADER));
  const policy = resolved.ok ? policyRefusal(resolved.actor, user.token) : null;
  const access = resolved.ok && !policy;
  const request = own || workspaces.length ? null : await latestRequest(user.id, user.email).catch(() => null);

  return NextResponse.json({
    access,
    account: resolved.ok ? resolved.actor.account : own,
    actor: resolved.ok
      ? {
          owner_id: resolved.actor.ownerId,
          user_id: resolved.actor.userId,
          email: resolved.actor.email,
          role: resolved.actor.role,
          client_names: resolved.actor.clientScope.limited ? resolved.actor.clientScope.clients : null,
        }
      : null,
    // The sign-in step the workspace asks for (two-step sign-in or SSO), when it isn't met yet.
    policy: policy && !policy.ok ? { code: policy.code, message: policy.error } : null,
    // The workspace asked for isn't open to this person any more.
    refused: !resolved.ok ? { code: resolved.code, message: resolved.error } : null,
    workspaces,
    invites: (invites ?? [])
      .filter((i) => orgActive(i.owner_id))
      .map((i) => ({ id: i.id, owner_id: i.owner_id, organization: orgName(i.owner_id), role: i.role, expires_at: i.invite_expires_at })),
    request: request ? { company: request.company, status: request.status, submitted_at: request.created_at } : null,
    integrations: {
      google_drive: googleDriveConfigured(),
      dropbox: dropboxConfigured(),
      s3: true,
    },
  });
}
