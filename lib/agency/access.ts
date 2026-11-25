// Who may use the agency library.
//
// Agency and Enterprise are sales-led: superadmin grants an account a row in
// agency_accounts after the enterprise contact form turns into a deal. Every
// agency API route starts with requireAgencyAccount.

import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { userIdFromAuthHeader } from "@/lib/decisionLayerHistory";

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
  created_at: string;
  updated_at: string;
}

export const AGENCY_ACCOUNT_COLUMNS =
  "user_id, tier, status, organization_name, auto_list_enabled, auto_list_threshold, audit_interval_hours, vault_mode, min_resolution, loudness_target, created_at, updated_at";

export async function loadAgencyAccount(userId: string): Promise<AgencyAccount | null> {
  const { data } = await supabaseAdmin
    .from("agency_accounts")
    .select(AGENCY_ACCOUNT_COLUMNS)
    .eq("user_id", userId)
    .maybeSingle();
  return (data as AgencyAccount | null) ?? null;
}

export type AgencyAuth =
  | { ok: true; userId: string; account: AgencyAccount }
  | { ok: false; response: NextResponse };

export async function requireAgencyAccount(req: Request): Promise<AgencyAuth> {
  const userId = await userIdFromAuthHeader(req.headers.get("authorization"));
  if (!userId) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }

  const account = await loadAgencyAccount(userId);
  if (!account || account.status !== "active") {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: account
            ? "This agency account is suspended. Contact KAIZORA to reactivate it."
            : "This account doesn't have agency access yet.",
          code: "NO_AGENCY_ACCESS",
        },
        { status: 403 },
      ),
    };
  }

  return { ok: true, userId, account };
}

export type KeyOwnerAuth =
  | { ok: true; userId: string; agency: boolean }
  | { ok: false; response: NextResponse };

/**
 * Who may make and revoke MCP / CLI keys: any signed-in account (Remix Studio scopes), with the library
 * scopes for an active agency account. A suspended agency account is refused, as before.
 */
export async function requireKeyOwner(req: Request): Promise<KeyOwnerAuth> {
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
  return { ok: true, userId, agency: Boolean(account) };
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
