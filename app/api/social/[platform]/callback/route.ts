import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { verifyOAuthState } from "@/lib/agency/oauthState";
import { derivedSigningKey, encryptJson } from "@/lib/agency/secrets";
import { isPlatform } from "@/lib/campaigns/catalog";
import { appUrl } from "@/lib/campaigns/data";
import { SOCIAL_PROVIDERS } from "@/lib/campaigns/social";

function backToSettings(params: Record<string, string>) {
  const url = new URL("/campaigns/social", appUrl());
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return NextResponse.redirect(url);
}

/**
 * GET /api/social/:platform/callback — where the platform sends the browser
 * back. Trusts the signed state, not a session.
 */
export async function GET(req: Request, { params }: { params: Promise<{ platform: string }> }) {
  const { platform } = await params;
  if (!isPlatform(platform)) return backToSettings({ connect_error: "Unknown platform." });
  const provider = SOCIAL_PROVIDERS[platform];

  const search = new URL(req.url).searchParams;
  if (search.get("error")) {
    return backToSettings({ connect_error: search.get("error_description") || "Access was not granted." });
  }
  const state = verifyOAuthState(search.get("state"), platform, derivedSigningKey("oauth-state"));
  const code = search.get("code");
  if (!state || !code) return backToSettings({ connect_error: "That connection link expired. Please try again." });

  try {
    const account = await provider.exchangeCode(code);
    const { error } = await supabaseAdmin.from("social_connections").upsert(
      {
        owner_id: state.uid,
        platform,
        external_id: account.external_id,
        account_name: account.account_name,
        avatar_url: account.avatar_url,
        credentials_encrypted: encryptJson(account.credentials),
        token_expires_at: account.credentials.expires_at ? new Date(account.credentials.expires_at).toISOString() : null,
        status: "active",
        last_error: null,
      },
      { onConflict: "owner_id,platform,external_id" },
    );
    if (error) throw new Error(error.message);
    return backToSettings({ connected: platform });
  } catch (error) {
    console.error("[social] callback failed", error);
    return backToSettings({ connect_error: `Couldn't connect ${provider.label}: ${(error as Error).message}`.slice(0, 300) });
  }
}
