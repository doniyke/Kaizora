// The social platforms campaigns post to, and the connected accounts.

import { supabaseAdmin } from "@/lib/supabaseServer";
import { decryptJson, encryptJson } from "@/lib/agency/secrets";
import type { Platform } from "@/lib/campaigns/catalog";
import { instagram } from "@/lib/campaigns/social/instagram";
import { tiktokProvider } from "@/lib/campaigns/social/tiktok";
import { SocialAuthError, type SocialCredentials, type SocialProvider } from "@/lib/campaigns/social/types";
import { youtube } from "@/lib/campaigns/social/youtube";

export const SOCIAL_PROVIDERS: Record<Platform, SocialProvider> = {
  instagram,
  tiktok: tiktokProvider,
  youtube,
};

export interface ConnectionRow {
  id: string;
  owner_id: string;
  platform: Platform;
  external_id: string;
  account_name: string;
  avatar_url: string | null;
  credentials_encrypted: string;
  token_expires_at: string | null;
  status: "active" | "error" | "revoked";
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

/** What the browser may see of a connection. */
export function connectionView(row: ConnectionRow) {
  return {
    id: row.id,
    platform: row.platform,
    account_name: row.account_name,
    avatar_url: row.avatar_url,
    status: row.status,
    last_error: row.last_error,
    created_at: row.created_at,
  };
}

export async function listConnections(ownerId: string): Promise<ConnectionRow[]> {
  const { data } = await supabaseAdmin
    .from("social_connections")
    .select("*")
    .eq("owner_id", ownerId)
    .neq("status", "revoked")
    .order("created_at", { ascending: true });
  return (data ?? []) as ConnectionRow[];
}

export async function loadConnection(ownerId: string, id: string): Promise<ConnectionRow | null> {
  const { data } = await supabaseAdmin
    .from("social_connections")
    .select("*")
    .eq("id", id)
    .eq("owner_id", ownerId)
    .maybeSingle();
  return (data as ConnectionRow | null) ?? null;
}

/** The connection's credentials, refreshed first when the token is close to expiring. */
export async function freshCredentials(connection: ConnectionRow): Promise<SocialCredentials> {
  const provider = SOCIAL_PROVIDERS[connection.platform];
  const current = decryptJson<SocialCredentials>(connection.credentials_encrypted);
  try {
    const next = await provider.refresh(current);
    if (!next) return current;
    await supabaseAdmin
      .from("social_connections")
      .update({
        credentials_encrypted: encryptJson(next),
        token_expires_at: next.expires_at ? new Date(next.expires_at).toISOString() : null,
        status: "active",
        last_error: null,
      })
      .eq("id", connection.id);
    return next;
  } catch (error) {
    if (error instanceof SocialAuthError) {
      await markConnectionBroken(connection.id, error.message);
    }
    throw error;
  }
}

export async function markConnectionBroken(id: string, message: string): Promise<void> {
  await supabaseAdmin
    .from("social_connections")
    .update({ status: "error", last_error: message.slice(0, 500) })
    .eq("id", id);
}

export function socialAvailability() {
  return Object.fromEntries(
    (Object.keys(SOCIAL_PROVIDERS) as Platform[]).map((platform) => [platform, SOCIAL_PROVIDERS[platform].configured()]),
  ) as Record<Platform, boolean>;
}
