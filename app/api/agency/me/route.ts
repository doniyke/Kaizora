import { NextRequest, NextResponse } from "next/server";
import { loadAgencyAccount, userIdFromRequest } from "@/lib/agency/access";
import { dropboxConfigured } from "@/lib/agency/connectors/dropbox";
import { googleDriveConfigured } from "@/lib/agency/connectors/googleDrive";

/**
 * GET /api/agency/me — does this account have agency access, and with what
 * settings. Answers 200 either way so the UI can show "request access"
 * instead of an error.
 */
export async function GET(req: NextRequest) {
  const userId = await userIdFromRequest(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const account = await loadAgencyAccount(userId);
  return NextResponse.json({
    access: account?.status === "active",
    account,
    integrations: {
      google_drive: googleDriveConfigured(),
      dropbox: dropboxConfigured(),
      s3: true,
    },
  });
}
