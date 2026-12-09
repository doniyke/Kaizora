// Who is acting, for which workspace, as what (build order step 2: team seats with roles).
//
// A workspace is an agency account; its owner is agency_accounts.user_id. A teammate (an
// enterprise_members row) acts on the owner's data, so every route keeps working with the owner's id,
// and their role decides what they may do. The browser says which workspace it is working in with the
// x-kaizora-workspace header; without it the person's own account (or their only workspace) is used.
// Membership, role and the workspace's sign-in policies are checked on every request.

import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { loadAgencyAccount, type AgencyAccount } from "@/lib/agency/access";
import { clientScopeFrom, type ClientScope } from "@/lib/agency/clientScopeRules";
import { logActivity, requestIp } from "@/lib/enterprise/activity";
import {
  POLICY_MESSAGES,
  ROLE_LABELS,
  canUseWorkspace,
  policyFailure,
  sessionClaims,
  type Role,
  type WorkspaceAccess,
  type WorkspaceRole,
} from "@/lib/enterprise/teamRules";
import { requestLabel } from "@/lib/enterprise/activityRules";
import { pilotEnded, pilotEndedMessage } from "@/lib/enterprise/pilotRules";

export const WORKSPACE_HEADER = "x-kaizora-workspace";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SessionUser {
  id: string;
  email: string | null;
  token: string;
  /** The address was confirmed (by email, or by the identity provider). */
  emailConfirmed?: boolean;
}

export interface WorkspaceActor {
  /** The workspace (agency account) acted on. */
  ownerId: string;
  /** The person acting. */
  userId: string;
  email: string | null;
  /** What the activity log calls them. */
  label: string;
  role: WorkspaceRole;
  membershipId: string | null;
  /** When this teammate was last seen (null for the owner). */
  lastSeenAt: string | null;
  clientScope: ClientScope;
  account: AgencyAccount;
}

export type WorkspaceResult =
  | { ok: true; actor: WorkspaceActor }
  | { ok: false; status: number; error: string; code: string };

/** The signed-in person from the bearer token, verified with Supabase Auth. */
export async function sessionUser(req: Request): Promise<SessionUser | null> {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  const { data } = await supabaseAdmin.auth.getUser(token);
  if (!data?.user) return null;
  return { id: data.user.id, email: data.user.email ?? null, token, emailConfirmed: Boolean(data.user.email_confirmed_at) };
}

interface MembershipRow {
  id: string;
  owner_id: string;
  role: Role;
  client_names: string[] | null;
  last_seen_at: string | null;
}

const MEMBER_COLUMNS = "id, owner_id, role, client_names, last_seen_at";

const refuse = (status: number, code: string, error: string): WorkspaceResult => ({ ok: false, status, code, error });

/**
 * The workspace this person acts in. `requested` is the x-kaizora-workspace header: an owner id, or
 * empty for their own account (or, when they have none, their first workspace).
 */
export async function resolveWorkspace(user: SessionUser, requested: string | null): Promise<WorkspaceResult> {
  const wanted = requested?.trim() || null;
  if (wanted && !UUID.test(wanted)) return refuse(400, "BAD_WORKSPACE", "That workspace isn't valid.");

  let membership: MembershipRow | null = null;
  let ownerId: string;

  if (!wanted || wanted === user.id) {
    const own = await loadAgencyAccount(user.id);
    if (own) {
      if (own.status !== "active") return refuse(403, "NO_AGENCY_ACCESS", "This agency account is suspended. Contact KAIZORA to reactivate it.");
      return {
        ok: true,
        actor: {
          ownerId: user.id,
          userId: user.id,
          email: user.email,
          label: user.email ?? "Owner",
          role: "owner",
          membershipId: null,
          lastSeenAt: null,
          clientScope: { limited: false },
          account: own,
        },
      };
    }
    if (wanted === user.id) return refuse(403, "NO_AGENCY_ACCESS", "This account doesn't have agency access yet.");
    const { data } = await supabaseAdmin
      .from("enterprise_members")
      .select(MEMBER_COLUMNS)
      .eq("user_id", user.id)
      .eq("status", "active")
      .order("accepted_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (!data) return refuse(403, "NO_AGENCY_ACCESS", "This account doesn't have agency access yet.");
    membership = data as MembershipRow;
    ownerId = membership.owner_id;
  } else {
    const { data } = await supabaseAdmin
      .from("enterprise_members")
      .select(MEMBER_COLUMNS)
      .eq("owner_id", wanted)
      .eq("user_id", user.id)
      .eq("status", "active")
      .maybeSingle();
    if (!data) return refuse(403, "NOT_A_MEMBER", "You're not a member of that workspace any more. Ask its admin to invite you again.");
    membership = data as MembershipRow;
    ownerId = wanted;
  }

  const account = await loadAgencyAccount(ownerId);
  if (!account || account.status !== "active") {
    return refuse(403, "NO_AGENCY_ACCESS", "This workspace is paused. Contact its owner.");
  }

  return {
    ok: true,
    actor: {
      ownerId,
      userId: user.id,
      email: user.email,
      label: user.email ?? "Team member",
      role: membership.role,
      membershipId: membership.id,
      lastSeenAt: membership.last_seen_at,
      clientScope: clientScopeFrom(membership.client_names),
      account,
    },
  };
}

/** The workspace's two-step sign-in and SSO rules for this session; null when they're met. */
/** A paid pilot that has ended: the workspace stays readable; changes are refused (pilotRules.ts). */
export function pilotRefusal(actor: WorkspaceActor, method: string): WorkspaceResult | null {
  if (method === "GET" || method === "HEAD") return null;
  if (!pilotEnded(actor.account, Date.now())) return null;
  return refuse(403, "PILOT_ENDED", pilotEndedMessage(actor.account.pilot_ends_at!));
}

export function policyRefusal(actor: WorkspaceActor, token: string): WorkspaceResult | null {
  const failure = policyFailure(
    { require_mfa: actor.account.require_mfa, sso_required: actor.account.sso_required },
    actor.role,
    sessionClaims(token),
  );
  return failure ? refuse(403, failure, POLICY_MESSAGES[failure]) : null;
}

const SEEN_EVERY_MS = 5 * 60_000;
const OPENED_EVERY_MS = 12 * 60 * 60_000;

/** A teammate was here: last seen moves at most every five minutes; "opened the workspace" twice a day at most. */
export function noteSeen(actor: WorkspaceActor, req: Request): void {
  if (!actor.membershipId) return;
  const last = actor.lastSeenAt ? Date.parse(actor.lastSeenAt) : 0;
  if (Date.now() - last < SEEN_EVERY_MS) return;
  void supabaseAdmin.from("enterprise_members").update({ last_seen_at: new Date().toISOString() }).eq("id", actor.membershipId).then(() => undefined);
  if (Date.now() - last >= OPENED_EVERY_MS) {
    void logActivity(actor.ownerId, { id: actor.userId, label: actor.label }, { action: "access.opened", ip: requestIp(req) });
  }
}

export function refusalResponse(result: Extract<WorkspaceResult, { ok: false }>): NextResponse {
  return NextResponse.json({ error: result.error, code: result.code }, { status: result.status });
}

// ── The Remix Studio and Campaigns, for a workspace ─────────────────────────

const recentRequests = new Map<string, number>();
const REQUEST_LOG_EVERY_MS = 10 * 60_000;

/**
 * Studio and Campaigns routes act for the workspace named by x-kaizora-workspace: the owner's projects,
 * campaigns and credits. Only the owner, admins and producers (of every client) create there; each
 * change is logged, the same kind of change by the same person at most every ten minutes.
 */
export async function actForWorkspace(
  req: Request,
  user: SessionUser,
  requested: string,
  area: "studio" | "campaigns",
  access: WorkspaceAccess = "create",
): Promise<{ ok: true; ownerId: string; actor: WorkspaceActor } | Extract<WorkspaceResult, { ok: false }>> {
  const result = await resolveWorkspace(user, requested);
  if (!result.ok) return result;
  const actor = result.actor;
  const policy = policyRefusal(actor, user.token) ?? pilotRefusal(actor, req.method);
  if (policy && !policy.ok) return policy;
  if (!canUseWorkspace(actor.role, actor.clientScope.limited, access)) {
    return refuse(
      403,
      "ROLE_FORBIDDEN",
      actor.clientScope.limited
        ? "Your access is limited to certain clients, so you can't work in the Remix Studio or Campaigns for this workspace."
        : access === "comment"
          ? `As ${ROLE_LABELS[actor.role]} you can read this campaign's thread, but not post in it. Ask an admin.`
          : `As ${ROLE_LABELS[actor.role]} you can see this workspace's work, but not create in the Remix Studio or Campaigns. Ask an admin.`,
    ) as Extract<WorkspaceResult, { ok: false }>;
  }
  noteSeen(actor, req);
  if (req.method !== "GET" && req.method !== "HEAD") {
    const pathname = new URL(req.url).pathname;
    const label = requestLabel(req.method, pathname);
    const key = `${actor.userId}:${actor.ownerId}:${label}`;
    const last = recentRequests.get(key) ?? 0;
    if (Date.now() - last > REQUEST_LOG_EVERY_MS) {
      recentRequests.set(key, Date.now());
      if (recentRequests.size > 5000) recentRequests.delete(recentRequests.keys().next().value as string);
      void logActivity(actor.ownerId, { id: actor.userId, label: actor.label }, {
        action: `${area}.request`,
        detail: { summary: label },
        ip: requestIp(req),
      });
    }
  }
  return { ok: true, ownerId: actor.ownerId, actor };
}
