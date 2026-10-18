import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { loadAgencyAccount } from "@/lib/agency/access";
import { exchangeDropboxCode } from "@/lib/agency/connectors/dropbox";
import { exchangeGoogleCode } from "@/lib/agency/connectors/googleDrive";
import { appBaseUrl } from "@/lib/agency/connectors/types";
import { verifyOAuthState, type OAuthProvider } from "@/lib/agency/oauthState";
import { derivedSigningKey, encryptJson } from "@/lib/agency/secrets";

function backToImport(params: Record<string, string>) {
  const url = new URL("/agency/import", appBaseUrl());
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return NextResponse.redirect(url);
}

/**
 * GET /api/agency/connectors/:provider/callback — where Google or Dropbox
 * sends the browser back. Trusts the signed state, not a session.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ provider: string }> },
) {
  const { provider: slug } = await params;
  const provider: OAuthProvider | null =
    slug === "google" ? "google_drive" : slug === "dropbox" ? "dropbox" : null;
  if (!provider) return backToImport({ connect_error: "Unknown provider." });

  const search = new URL(req.url).searchParams;
  if (search.get("error")) {
    return backToImport({ connect_error: search.get("error_description") || "Access was not granted." });
  }

  const state = verifyOAuthState(search.get("state"), provider, derivedSigningKey("oauth-state"));
  const code = search.get("code");
  if (!state || !code) {
    return backToImport({ connect_error: "That connection link expired. Please try again." });
  }

  const account = await loadAgencyAccount(state.uid);
  if (!account || account.status !== "active") {
    return backToImport({ connect_error: "This account doesn't have agency access." });
  }

  try {
    const connected =
      provider === "google_drive" ? await exchangeGoogleCode(code) : await exchangeDropboxCode(code);

    const { error } = await supabaseAdmin.from("library_connectors").insert({
      owner_id: state.uid,
      provider,
      label: connected.email,
      credentials_encrypted: encryptJson({ refreshToken: connected.refreshToken }),
      config: "accountId" in connected && connected.accountId ? { account_id: connected.accountId } : {},
    });
    if (error) throw new Error(error.message);

    return backToImport({ connected: provider });
  } catch (error) {
    console.error("[agency/connectors] callback failed", error);
    return backToImport({ connect_error: (error as Error).message.slice(0, 200) });
  }
}
