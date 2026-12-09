import { after, NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { sendAgencyAccessGrantedEmail } from "@/lib/email";
import { createNotification } from "@/lib/notifications";
import { isSuperadminUserId } from "@/lib/superadminServer";
import { userIdFromAuthHeader } from "@/lib/decisionLayerHistory";
import { isUuid } from "@/lib/agency/access";

async function requireSuperadmin(req: NextRequest): Promise<string | null> {
  const userId = await userIdFromAuthHeader(req.headers.get("authorization"));
  return userId && (await isSuperadminUserId(userId)) ? userId : null;
}

/** Tell someone their Agency Library is ready: an email and an in-app notification. */
function welcomeToAgency(userId: string, organizationName: string | null) {
  after(async () => {
    await createNotification({
      user_id: userId,
      type: "agency_access_granted",
      title: "Your Agency Library is ready",
      body: "Import your files and the agents will tag, score and audit them.",
      link: "/agency",
    });
    const { data } = await supabaseAdmin.auth.admin.getUserById(userId);
    const email = data?.user?.email;
    if (email) await sendAgencyAccessGrantedEmail({ to: email, organizationName });
  });
}

/** Auth has no lookup by email; page through users. Fine for a rare admin action. */
async function findUserIdByEmail(email: string): Promise<string | null> {
  const wanted = email.trim().toLowerCase();
  for (let page = 1; page <= 20; page += 1) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error(error.message);
    const match = data.users.find((user) => user.email?.toLowerCase() === wanted);
    if (match) return match.id;
    if (data.users.length < 1000) return null;
  }
  return null;
}

/**
 * Library assets and marketplace listings hang off a profile, which the app
 * creates when someone first signs in. Accounts that never went through that
 * step — the superadmin login skips it — get the same minimal profile the
 * sign-in pages would create. Returns a problem message, or null when fine.
 */
async function ensureProfile(userId: string): Promise<string | null> {
  const { data: existing } = await supabaseAdmin
    .from("profiles")
    .select("id")
    .eq("id", userId)
    .maybeSingle();
  if (existing) return null;

  const { data } = await supabaseAdmin.auth.admin.getUserById(userId);
  const user = data?.user;
  if (!user) return "No KAIZORA account with that id.";

  const { error } = await supabaseAdmin.from("profiles").upsert(
    {
      id: userId,
      display_name: user.user_metadata?.full_name || user.email,
      avatar_url: user.user_metadata?.avatar_url || "",
      date_of_birth: user.user_metadata?.date_of_birth || null,
      role: "user",
    },
    { onConflict: "id", ignoreDuplicates: true },
  );
  return error ? `Couldn't set up a profile for this account: ${error.message}` : null;
}

/** GET /api/admin/enterprise — the lead pipeline and every agency account. */
export async function GET(req: NextRequest) {
  if (!(await requireSuperadmin(req))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const [{ data: leads }, { data: accounts }] = await Promise.all([
    supabaseAdmin.from("enterprise_leads").select("*").order("created_at", { ascending: false }).limit(200),
    supabaseAdmin.from("agency_accounts").select("*").order("created_at", { ascending: false }),
  ]);

  const withEmails = await Promise.all(
    (accounts ?? []).map(async (account) => {
      const { data } = await supabaseAdmin.auth.admin.getUserById(account.user_id);
      const stats = await supabaseAdmin
        .rpc("agency_library_stats", { p_owner: account.user_id })
        .then(({ data: result }) => result as Record<string, number> | null);
      return { ...account, email: data?.user?.email ?? null, library: stats };
    }),
  );

  return NextResponse.json({ leads: leads ?? [], accounts: withEmails });
}

/**
 * POST /api/admin/enterprise — grant agency access.
 * { email | user_id | lead_id, tier: "agency" | "enterprise", organization_name }
 */
export async function POST(req: NextRequest) {
  const adminId = await requireSuperadmin(req);
  if (!adminId) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const tier = body.tier === "enterprise" ? "enterprise" : "agency";

  let lead: { id: string; user_id: string | null; email: string; company: string } | null = null;
  if (isUuid(body.lead_id)) {
    const { data } = await supabaseAdmin
      .from("enterprise_leads")
      .select("id, user_id, email, company")
      .eq("id", body.lead_id)
      .maybeSingle();
    lead = data;
  }

  let userId: string | null = isUuid(body.user_id) ? body.user_id : lead?.user_id ?? null;
  const email = String(body.email ?? lead?.email ?? "").trim();
  if (!userId && email) userId = await findUserIdByEmail(email);
  if (!userId) {
    return NextResponse.json(
      { error: "No KAIZORA account with that email. Ask them to sign up first, then grant access." },
      { status: 404 },
    );
  }

  const profileProblem = await ensureProfile(userId);
  if (profileProblem) return NextResponse.json({ error: profileProblem }, { status: 500 });

  const { data: before } = await supabaseAdmin
    .from("agency_accounts")
    .select("status")
    .eq("user_id", userId)
    .maybeSingle();

  const { data, error } = await supabaseAdmin
    .from("agency_accounts")
    .upsert(
      {
        user_id: userId,
        tier,
        status: "active",
        organization_name: String(body.organization_name ?? lead?.company ?? "").trim().slice(0, 160) || null,
        lead_id: lead?.id ?? null,
        granted_by: adminId,
        // Enterprise is campaigns and content management, not the marketplace (Charles 2026-11-30): a new
        // workspace starts private. A re-grant keeps what the account had.
        ...(before ? {} : { vault_mode: true, auto_list_enabled: false }),
      },
      { onConflict: "user_id" },
    )
    .select("*")
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  // Granted here, the workspace is signed for good: a paid pilot's tier limits and end date go
  // (20261209_enterprise_pilots.sql; an error before that migration is run is ignored).
  if (data.pilot_tier) {
    await supabaseAdmin.from("agency_accounts").update({ pilot_tier: null, pilot_started_at: null, pilot_ends_at: null }).eq("user_id", userId);
  }

  if (lead) {
    await supabaseAdmin.from("enterprise_leads").update({ status: "won", user_id: userId }).eq("id", lead.id);
  }
  // Only the first grant (or a reactivation) gets the welcome, not every re-save.
  if (before?.status !== "active") welcomeToAgency(userId, data.organization_name ?? null);
  return NextResponse.json({ account: data });
}

/**
 * PATCH /api/admin/enterprise
 * { kind: "lead", id, status } or { kind: "account", user_id, status?, tier? }
 */
export async function PATCH(req: NextRequest) {
  if (!(await requireSuperadmin(req))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const body = await req.json().catch(() => ({}));

  if (body.kind === "lead" && isUuid(body.id)) {
    if (!["new", "contacted", "qualified", "won", "lost"].includes(body.status)) {
      return NextResponse.json({ error: "Unknown lead status." }, { status: 400 });
    }
    const { error } = await supabaseAdmin.from("enterprise_leads").update({ status: body.status }).eq("id", body.id);
    return error ? NextResponse.json({ error: error.message }, { status: 500 }) : NextResponse.json({ ok: true });
  }

  if (body.kind === "account" && isUuid(body.user_id)) {
    const updates: Record<string, unknown> = {};
    if (body.status === "active" || body.status === "suspended") updates.status = body.status;
    if (body.tier === "agency" || body.tier === "enterprise") updates.tier = body.tier;
    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: "Nothing to change." }, { status: 400 });
    }
    const { data: before } = await supabaseAdmin
      .from("agency_accounts")
      .select("status, organization_name")
      .eq("user_id", body.user_id)
      .maybeSingle();
    const { error } = await supabaseAdmin.from("agency_accounts").update(updates).eq("user_id", body.user_id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    if (before && before.status !== "active" && updates.status === "active") {
      welcomeToAgency(body.user_id, before.organization_name ?? null);
    }
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Unknown change." }, { status: 400 });
}
