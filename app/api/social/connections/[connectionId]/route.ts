import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { errorResponse, notFound, requireUser, validId } from "@/lib/campaigns/http";

/**
 * DELETE /api/social/connections/:connectionId — disconnect. The tokens are
 * wiped; scheduled posts through it turn into "post it yourself" reminders.
 */
export async function DELETE(req: Request, { params }: { params: Promise<{ connectionId: string }> }) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { connectionId } = await params;
  if (!validId(connectionId)) return notFound();
  try {
    const { data } = await supabaseAdmin
      .from("social_connections")
      .update({ status: "revoked", credentials_encrypted: "revoked", last_error: null })
      .eq("id", connectionId)
      .eq("owner_id", caller.userId)
      .select("id")
      .maybeSingle();
    if (!data) return notFound("Account not found.");
    await supabaseAdmin
      .from("campaign_posts")
      .update({ method: "manual", connection_id: null })
      .eq("connection_id", connectionId)
      .eq("owner_id", caller.userId)
      .eq("status", "scheduled");
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "disconnect social account");
  }
}
