// Who may use the agency library.
//
// Agency and Enterprise are sales-led: superadmin grants an account a row in
// agency_accounts after the enterprise contact form turns into a deal. Every
// agency API route starts with requireAgencyAccount.

import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { userIdFromAuthHeader } from "@/lib/decisionLayerHistory";
import {
  WORKSPACE_HEADER,
  noteSeen,
  pilotRefusal,
  policyRefusal,
  refusalResponse,
  resolveWorkspace,
  sessionUser,
  type WorkspaceActor,
} from "@/lib/enterprise/workspace";
import { ROLE_LABELS, can, clientLimitedMayUse, permissionForMethod, type Permission } from "@/lib/enterprise/teamRules";
import { pilotEnded, pilotFeatureProblem } from "@/lib/enterprise/pilotRules";

export interface AgencyAccount {
  user_id: string;
  tier: "agency" | "enterprise";
  status: "active" | "suspended";
  organization_name: string | null;
  auto_list_enabled: boolean;
  auto_list_threshold: number;
  audit_interval_hours: number;
  /** Private Vault: nothing on this account is ever listed on the marketplace. */
  vault_mode: boolean;
  /** Delivery specs the audit agent checks files against. */
  min_resolution: "none" | "hd" | "4k";
  loudness_target: "social" | "broadcast" | "off";
  /** Team and sign-in policies (20261130_enterprise_teams_control.sql). */
  seat_limit: number;
  require_mfa: boolean;
  sso_required: boolean;
  invite_domains: string[];
  approval_steps: unknown;
  /** The paid pilot that switched this workspace on (20261209_enterprise_pilots.sql); null when sales did. */
  pilot_tier: string | null;
  pilot_ends_at: string | null;
  created_at: string;
  updated_at: string;
}

export const AGENCY_ACCOUNT_COLUMNS =
  "user_id, tier, status, organization_name, auto_list_enabled, auto_list_threshold, audit_interval_hours, vault_mode, min_resolution, loudness_target, seat_limit, require_mfa, sso_required, invite_domains, approval_steps, pilot_tier, pilot_ends_at, created_at, updated_at";

/** The policy columns as they are before 20261130 is run: no limits switched on. */
const POLICY_DEFAULTS = { seat_limit: 10, require_mfa: false, sso_required: false, invite_domains: [] as string[], approval_steps: null };

export async function loadAgencyAccount(userId: string): Promise<AgencyAccount | null> {
  // "*" so the workspace keeps working before 20261130 adds the policy columns.
  const { data } = await supabaseAdmin
    .from("agency_accounts")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  if (!data) return null;
  const row = data as Partial<AgencyAccount> & Record<string, unknown>;
  const account: Record<string, unknown> = {};
  for (const column of AGENCY_ACCOUNT_COLUMNS.split(", ")) {
    account[column] = row[column] ?? (POLICY_DEFAULTS as Record<string, unknown>)[column] ?? null;
  }
  return account as unknown as AgencyAccount;
}

export type AgencyAuth =
  | {
      ok: true;
      /** The workspace's owner: every query is scoped to this account. */
      userId: string;
      account: AgencyAccount;
      /** The person acting, their role and client limit. */
      actor: WorkspaceActor;
    }
  | { ok: false; response: NextResponse };

/**
 * Every Enterprise (agency) API route starts here. The workspace is the caller's own account or one they
 * are a member of (x-kaizora-workspace); its sign-in policies must be met; the caller's role must allow
 * `need` (by default: reading for GET, changing for the rest); and someone limited to some clients may
 * only use the routes that narrow their answers to those clients.
 */
export async function requireAgencyAccount(req: Request, need?: Permission): Promise<AgencyAuth> {
  const user = await sessionUser(req);
  if (!user) {
    return { ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }

  const result = await resolveWorkspace(user, req.headers.get(WORKSPACE_HEADER));
  if (!result.ok) return { ok: false, response: refusalResponse(result) };
  const actor = result.actor;

  const policy = policyRefusal(actor, user.token) ?? pilotRefusal(actor, req.method);
  if (policy && !policy.ok) return { ok: false, response: refusalResponse(policy) };

  const permission = need ?? permissionForMethod(req.method);
  if (!can(actor.role, permission)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: `As ${ROLE_LABELS[actor.role]} in this workspace you can't do that. Ask an admin.`, code: "ROLE_FORBIDDEN" },
        { status: 403 },
      ),
    };
  }

  if (actor.clientScope.limited && !clientLimitedMayUse(new URL(req.url).pathname)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Your access is limited to certain clients, so this part of the workspace isn't open to you.", code: "CLIENT_LIMITED" },
        { status: 403 },
      ),
    };
  }

  noteSeen(actor, req);
  return { ok: true, userId: actor.ownerId, account: actor.account, actor };
}

export type KeyOwnerAuth =
  | { ok: true; userId: string; agency: boolean; actor?: WorkspaceActor }
  | { ok: false; response: NextResponse };

/**
 * Who may make and revoke MCP / CLI keys: any signed-in account (Remix Studio scopes), with the library
 * scopes for an active agency account. A suspended agency account is refused, as before.
 */
export async function requireKeyOwner(req: Request): Promise<KeyOwnerAuth> {
  // Working in a workspace someone else owns: its keys, for its admins only.
  const workspace = req.headers.get(WORKSPACE_HEADER);
  if (workspace) {
    const user = await sessionUser(req);
    if (user && workspace !== user.id) {
      const auth = await requireAgencyAccount(req, "manage");
      if (!auth.ok) return auth;
      return { ok: true, userId: auth.userId, agency: workspaceKeys(auth.account), actor: auth.actor };
    }
  }
  const userId = await userIdFromAuthHeader(req.headers.get("authorization"));
  if (!userId) {
    return { ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const account = await loadAgencyAccount(userId);
  if (account && account.status !== "active") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "This agency account is suspended. Contact KAIZORA to reactivate it.", code: "NO_AGENCY_ACCESS" },
        { status: 403 },
      ),
    };
  }
  return { ok: true, userId, agency: workspaceKeys(account) };
}

/** Keys reach the workspace's library and campaigns; a paid pilot below Pro (or one that's over) keeps the Remix Studio scopes everyone has. */
function workspaceKeys(account: AgencyAccount | null): boolean {
  return Boolean(account) && !pilotFeatureProblem(account, "agent_keys") && !pilotEnded(account, Date.now());
}

/** Shared by the worker and the API: reads the bearer user without requiring agency access. */
export async function userIdFromRequest(req: Request): Promise<string | null> {
  return userIdFromAuthHeader(req.headers.get("authorization"));
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string | null | undefined): value is string {
  return Boolean(value && UUID_PATTERN.test(value));
}
