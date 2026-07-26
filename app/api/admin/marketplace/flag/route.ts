import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { SUPERADMIN_EMAIL } from "@/lib/superadmin";
import {
  sendContentFlaggedEmail,
  sendContentRemovedEmail,
} from "@/lib/email";
import { createNotification } from "@/lib/notifications";

const REPORT_REASON_LABELS: Record<string, string> = {
  copyright: "Copyright / DMCA",
  nudity: "Nudity / Explicit",
  violence: "Violence / Gore",
  hate_speech: "Hate Speech",
  spam: "Spam / Misleading",
  other: "Other",
};

async function getUserEmail(uid: string | null | undefined): Promise<string | null> {
  if (!uid) return null;
  try {
    const { data } = await supabaseAdmin.auth.admin.getUserById(uid);
    return data?.user?.email || null;
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization");
    const token = authHeader?.replace("Bearer ", "");
    if (!token) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: userData } = await supabaseAdmin.auth.getUser(token);
    if (!userData?.user) {
      return NextResponse.json({ error: "Invalid user" }, { status: 401 });
    }
    if (userData.user.email !== SUPERADMIN_EMAIL) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { asset_id, reason, description, action } = await req.json();
    if (!asset_id || !reason || !action) {
      return NextResponse.json(
        { error: "asset_id, reason, and action are required" },
        { status: 400 },
      );
    }
    if (!["flag", "remove"].includes(action)) {
      return NextResponse.json(
        { error: "action must be flag or remove" },
        { status: 400 },
      );
    }

    const { data: asset } = await supabaseAdmin
      .from("assets")
      .select("id, owner_id, title")
      .eq("id", asset_id)
      .single();

    if (!asset) {
      return NextResponse.json({ error: "Asset not found" }, { status: 404 });
    }

    const reasonLabel = REPORT_REASON_LABELS[reason] || reason;
    const adminNote = description?.trim() || null;
    const ownerEmail = await getUserEmail(asset.owner_id);

    if (action === "flag") {
      await supabaseAdmin
        .from("assets")
        .update({
          is_public: false,
          moderation_status: "flagged_medium",
        })
        .eq("id", asset_id);

      await supabaseAdmin.from("content_flags").insert({
        asset_id,
        source: "user_report",
        status: "pending",
        report_reason: reason,
        report_description: adminNote,
        admin_note: `Flagged directly by admin${adminNote ? `: ${adminNote}` : ""}`,
      });

      if (asset.owner_id) {
        createNotification({
          user_id: asset.owner_id,
          type: "content_flagged",
          title: "Your asset has been flagged for review",
          body: `"${asset.title || "Untitled"}" was hidden pending admin review`,
          link: "/creator/reports",
        }).catch(() => {});
      }

      if (ownerEmail) {
        sendContentFlaggedEmail({
          to: ownerEmail,
          assetTitle: asset.title || "Untitled",
          source: "user_report",
          reason: `${reasonLabel}${adminNote ? ` — ${adminNote}` : ""}`,
        }).catch(() => {});
      }

      return NextResponse.json({ success: true, action: "flagged" });
    }

    await supabaseAdmin
      .from("assets")
      .update({
        is_public: false,
        moderation_status: "removed",
      })
      .eq("id", asset_id);

    await supabaseAdmin.from("content_flags").insert({
      asset_id,
      source: "user_report",
      status: "removed",
      report_reason: reason,
      report_description: adminNote,
      reviewed_by: userData.user.id,
      reviewed_at: new Date().toISOString(),
      admin_note: `Removed directly by admin${adminNote ? `: ${adminNote}` : ""}`,
    });

    if (asset.owner_id) {
      createNotification({
        user_id: asset.owner_id,
        type: "content_removed",
        title: "Your asset has been removed",
        body: `"${asset.title || "Untitled"}" was removed by admin action`,
        link: "/creator/reports",
      }).catch(() => {});
    }

    if (ownerEmail) {
      sendContentRemovedEmail({
        to: ownerEmail,
        assetTitle: asset.title || "Untitled",
        reason: reasonLabel,
        adminNote: adminNote || "",
      }).catch(() => {});
    }

    return NextResponse.json({ success: true, action: "removed" });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
