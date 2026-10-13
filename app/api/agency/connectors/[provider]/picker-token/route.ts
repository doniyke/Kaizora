import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { isUuid, requireAgencyAccount } from "@/lib/agency/access";
import { loadConnector } from "@/lib/agency/connectors";
import { googleAccessToken, googleDriveConfigured, googlePickerConfig } from "@/lib/agency/connectors/googleDrive";
import { ConnectorAuthError } from "@/lib/agency/connectors/types";
import { decryptJson } from "@/lib/agency/secrets";

/**
 * POST /api/agency/connectors/google/picker-token  { connector_id }
 *
 * What the browser needs to open Google's Picker on this connection's Drive:
 * a short-lived access token (drive.file scope — it can only reach files the
 * client picks), the Picker API key and the app id.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ provider: string }> },
) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;

  const { provider } = await params;
  if (provider !== "google") return NextResponse.json({ error: "Unknown provider." }, { status: 404 });
  if (!googleDriveConfigured()) {
    return NextResponse.json({ error: "Google Drive isn't set up on this server yet." }, { status: 503 });
  }

  const body = await req.json().catch(() => ({}));
  if (!isUuid(body.connector_id)) return NextResponse.json({ error: "Connection not found." }, { status: 404 });

  const connector = await loadConnector(body.connector_id, auth.userId);
  if (!connector || connector.provider !== "google_drive" || connector.status === "revoked") {
    return NextResponse.json({ error: "Connection not found." }, { status: 404 });
  }

  try {
    const { refreshToken } = decryptJson<{ refreshToken: string }>(connector.credentials_encrypted);
    const { accessToken, expiresIn } = await googleAccessToken(refreshToken);
    const picker = googlePickerConfig();
    return NextResponse.json({
      access_token: accessToken,
      expires_in: expiresIn,
      developer_key: picker.developerKey,
      app_id: picker.appId,
    });
  } catch (error) {
    if (error instanceof ConnectorAuthError) {
      await supabaseAdmin
        .from("library_connectors")
        .update({ status: "error", last_error: error.message })
        .eq("id", connector.id);
      return NextResponse.json(
        { error: "Google Drive access has expired. Disconnect and connect Google Drive again." },
        { status: 400 },
      );
    }
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}
