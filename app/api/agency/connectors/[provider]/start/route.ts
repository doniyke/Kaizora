import { NextRequest, NextResponse } from "next/server";
import { requireAgencyAccount } from "@/lib/agency/access";
import { dropboxAuthorizeUrl, dropboxConfigured } from "@/lib/agency/connectors/dropbox";
import { googleAuthorizeUrl, googleDriveConfigured } from "@/lib/agency/connectors/googleDrive";
import { createOAuthState } from "@/lib/agency/oauthState";
import { derivedSigningKey } from "@/lib/agency/secrets";

/**
 * POST /api/agency/connectors/:provider/start  (provider: google | dropbox)
 *
 * Returns the provider's consent URL. Called with the bearer token, so the
 * signed state carries who is connecting through the redirect round trip.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ provider: string }> },
) {
  // Connecting a storage account is for the owner and admins.
  const auth = await requireAgencyAccount(req, "manage");
  if (!auth.ok) return auth.response;

  const { provider } = await params;
  const key = derivedSigningKey("oauth-state");

  if (provider === "google") {
    if (!googleDriveConfigured()) {
      return NextResponse.json({ error: "Google Drive isn't set up on this server yet." }, { status: 503 });
    }
    return NextResponse.json({ url: googleAuthorizeUrl(createOAuthState(auth.userId, "google_drive", key)) });
  }
  if (provider === "dropbox") {
    if (!dropboxConfigured()) {
      return NextResponse.json({ error: "Dropbox isn't set up on this server yet." }, { status: 503 });
    }
    return NextResponse.json({ url: dropboxAuthorizeUrl(createOAuthState(auth.userId, "dropbox", key)) });
  }
  return NextResponse.json({ error: "Unknown provider." }, { status: 404 });
}
