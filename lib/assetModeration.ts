// Run AI moderation on a marketplace asset and act on the result: publish it
// when clean, reject it when it clearly breaks brand or copyright rules, hide
// and flag it for an admin otherwise, and tell the owner either way.
//
// Shared by /api/assets/moderate (a creator's upload) and the agency
// auto-list agent, so an auto-listed asset goes through exactly the review a
// hand-uploaded one does.

import { supabaseAdmin } from "@/lib/supabaseServer";
import { moderateAsset } from "@/lib/ai/contentModerationAgent";
import {
  sendContentAutoBlockedEmail,
  sendContentFlaggedEmail,
} from "@/lib/email";
import { createNotification } from "@/lib/notifications";
import { serverLog } from "@/lib/debugLogs";

export interface ModeratedAsset {
  id: string;
  owner_id: string;
  content_type: string;
  storage_path: string;
  thumbnail_path: string | null;
  title: string | null;
  description: string | null;
}

async function notifyOwner(
  ownerId: string,
  notify: (email: string) => Promise<void>,
) {
  try {
    const { data } = await supabaseAdmin.auth.admin.getUserById(ownerId);
    const email = data?.user?.email;
    if (email) {
      notify(email).catch(() => {});
    }
  } catch (e) {
    console.error("[assets/moderate] notify owner failed", e);
  }
}

export async function moderateAndPublish(
  asset: ModeratedAsset,
  reviewedBy: string,
) {
  const result = await moderateAsset({
    id: asset.id,
    content_type: asset.content_type,
    storage_path: asset.storage_path,
    thumbnail_path: asset.thumbnail_path,
    title: asset.title as string,
    description: asset.description,
    user_id: asset.owner_id,
  });

  serverLog("KAIZORA_LOG_API_ASSET_MODERATION", "info", "[assets/moderate] result", {
    assetId: asset.id,
    ownerId: asset.owner_id,
    contentType: asset.content_type,
    title: asset.title,
    severity: result.severity,
    isSafe: result.is_safe,
    scores: result.scores,
    explanation: result.explanation,
    scanned: result.scanned,
    highThreshold: result.high_threshold,
    mediumThreshold: result.medium_threshold,
  });

  if (result.is_safe) {
    // ── Clean — publish the asset ──
    await supabaseAdmin
      .from("assets")
      .update({ is_public: true, moderation_status: "approved" })
      .eq("id", asset.id);

    // Notify the creator that their asset is now live.
    createNotification({
      user_id: asset.owner_id,
      type: "asset_published",
      title: "Your asset is live",
      body: `"${asset.title || "Untitled"}" passed review and is on the marketplace`,
      link: "/creator/assets",
      metadata: { asset_id: asset.id },
    });

    // Keep an audit trail for successful scans too. Previously only flagged
    // scans were written, which made approved moderation invisible to admins.
    await supabaseAdmin.from("content_flags").insert({
      asset_id: asset.id,
      source: "ai_scan",
      status: "approved",
      severity: null,
      categories: result.scores,
      ai_explanation: result.explanation,
      reviewed_by: reviewedBy,
      reviewed_at: new Date().toISOString(),
      admin_note: `Auto-approved by AI moderation (${result.scanned})`,
    });

    return {
      safe: true as const,
      severity: "none" as const,
      scores: result.scores,
      explanation: result.explanation,
    };
  }

  // ── Rejected or flagged — keep hidden, insert content_flag ──
  await supabaseAdmin
    .from("assets")
    .update({
      is_public: false,
      moderation_status: result.rejected
        ? "removed"
        : result.severity === "high"
          ? "flagged_high"
          : "flagged_medium",
    })
    .eq("id", asset.id);

  await supabaseAdmin.from("content_flags").insert({
    asset_id: asset.id,
    source: "ai_scan",
    status: result.rejected ? "removed" : "pending",
    severity: result.severity,
    categories: result.scores,
    ai_explanation: result.explanation,
    ...(result.rejected
      ? {
          reviewed_at: new Date().toISOString(),
          admin_note: `Rejected automatically by AI moderation (${result.scanned})`,
        }
      : {}),
  });

  // In-app notification to owner
  try {
    if (result.severity === "high") {
      createNotification({
        user_id: asset.owner_id,
        type: "content_blocked",
        title: "Your upload was blocked",
        body: `"${asset.title || "Untitled"}" was blocked by our AI moderation`,
        link: "/creator/reports",
      }).catch(() => {});
    } else {
      createNotification({
        user_id: asset.owner_id,
        type: "content_flagged",
        title: "Your content is under review",
        body: `"${asset.title || "Untitled"}" was flagged by our AI for admin review`,
        link: "/creator/reports",
      }).catch(() => {});
    }
  } catch {
    // ignore
  }

  // Fire-and-forget email to owner
  try {
    if (result.severity === "high") {
      await notifyOwner(asset.owner_id, (email) =>
        sendContentAutoBlockedEmail({
          to: email,
          assetTitle: asset.title || "Untitled",
          categories: (result.scores || {}) as Parameters<
            typeof sendContentAutoBlockedEmail
          >[0]["categories"],
        }),
      );
    } else {
      await notifyOwner(asset.owner_id, (email) =>
        sendContentFlaggedEmail({
          to: email,
          assetTitle: asset.title || "Untitled",
          source: "ai_scan",
          reason:
            result.scanned === "unavailable"
              ? "Our automatic check couldn't finish, so an admin will review it"
              : "Our AI detected possible policy violations",
        }),
      );
    }
  } catch (e) {
    console.error("[assets/moderate] email error", e);
  }

  return {
    safe: false as const,
    rejected: result.rejected,
    severity: result.severity,
    scores: result.scores,
    explanation: result.explanation,
  };
}
