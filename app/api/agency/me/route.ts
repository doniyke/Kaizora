import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { loadAgencyAccount, userIdFromRequest } from "@/lib/agency/access";
import { dropboxConfigured } from "@/lib/agency/connectors/dropbox";
import { googleDriveConfigured } from "@/lib/agency/connectors/googleDrive";

/** The latest enterprise inquiry from this person, matched by account or email. */
async function latestRequest(userId: string) {
  const byUser = await supabaseAdmin
    .from("enterprise_leads")
    .select("company, status, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (byUser.data) return byUser.data;

  const { data: user } = await supabaseAdmin.auth.admin.getUserById(userId);
  const email = user?.user?.email;
  if (!email) return null;
  const byEmail = await supabaseAdmin
    .from("enterprise_leads")
    .select("company, status, created_at")
    .ilike("email", email.replace(/[\\%_]/g, (char) => `\\${char}`))
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return byEmail.data ?? null;
}

/**
 * GET /api/agency/me — does this account have agency access, and with what
 * settings. Answers 200 either way so the UI can show "request access" (or
 * "request received") instead of an error.
 */
export async function GET(req: NextRequest) {
  const userId = await userIdFromRequest(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const account = await loadAgencyAccount(userId);
  const access = account?.status === "active";
  const request = access ? null : await latestRequest(userId).catch(() => null);

  return NextResponse.json({
    access,
    account,
    request: request
      ? { company: request.company, status: request.status, submitted_at: request.created_at }
      : null,
    integrations: {
      google_drive: googleDriveConfigured(),
      dropbox: dropboxConfigured(),
      s3: true,
    },
  });
}
