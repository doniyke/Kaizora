// A client's comments and decision on a review link that takes feedback (no KAIZORA account needed).
// The link's own checks apply first (revoked, expired, password); then a per-visitor limit.

import { supabaseAdmin } from "@/lib/supabaseServer";
import { createNotification } from "@/lib/notifications";
import { shareVisitorHash, unlockShareLink, type Visitor } from "@/lib/agency/collections";
import { createAttemptLimiter } from "@/lib/agency/shareLinks";
import { logActivity } from "@/lib/enterprise/activity";
import { clientDecision } from "@/lib/enterprise/approvals";

// Thirty notes per link and visitor every ten minutes.
const feedbackLimiter = createAttemptLimiter(30, 10 * 60_000);

const KINDS = new Set(["comment", "approved", "changes_requested"]);

function text(value: unknown, max: number): string | null {
  return typeof value === "string" ? value.replace(/\r\n/g, "\n").trim().slice(0, max) || null : null;
}

export async function submitShareFeedback(token: string, visitor: Visitor, input: Record<string, unknown>) {
  const unlocked = await unlockShareLink(token, visitor);
  if (!unlocked.ok) return { status: unlocked.status } as const;
  const link = unlocked.link as { id: string; owner_id: string; collection_id: string; label: string; allow_feedback?: boolean; approval_id?: string | null };
  if (!link.allow_feedback) return { status: "not_allowed", error: "This link doesn't take comments." } as const;

  const key = `${link.id}:${shareVisitorHash(visitor.ip) ?? "unknown"}`;
  if (feedbackLimiter.blocked(key)) return { status: "rate_limited" } as const;
  feedbackLimiter.record(key);

  const kind = typeof input.kind === "string" && KINDS.has(input.kind) ? input.kind : null;
  const name = text(input.name, 80);
  const body = text(input.body, 2000);
  const email = text(input.email, 254);
  if (!kind) return { status: "bad_request", error: "Comment, approve or ask for changes." } as const;
  if (!name) return { status: "bad_request", error: "Add your name so the team knows who it's from." } as const;
  if (kind !== "approved" && !body) return { status: "bad_request", error: kind === "comment" ? "Write a comment." : "Say what should change." } as const;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { status: "bad_request", error: "That email address doesn't look right." } as const;

  // A comment on one file must be one of this link's files.
  let assetId: string | null = null;
  if (typeof input.asset_id === "string" && input.asset_id) {
    const { data } = await supabaseAdmin
      .from("library_collection_items")
      .select("library_asset_id")
      .eq("collection_id", link.collection_id)
      .eq("library_asset_id", input.asset_id)
      .maybeSingle();
    if (!data) return { status: "bad_request", error: "That file isn't on this link." } as const;
    assetId = input.asset_id;
  }
  if (kind !== "comment" && assetId) return { status: "bad_request", error: "Approve or ask for changes on the whole set." } as const;

  const { error } = await supabaseAdmin.from("library_share_feedback").insert({
    link_id: link.id,
    owner_id: link.owner_id,
    library_asset_id: assetId,
    kind,
    name,
    email,
    body,
    ip_hash: shareVisitorHash(visitor.ip),
  });
  if (error) {
    console.error("[share/feedback] not saved", error.message);
    return { status: "error", error: "Your note couldn't be saved. Try again." } as const;
  }

  let applied = false;
  if (link.approval_id && (kind === "approved" || kind === "changes_requested")) {
    const outcome = await clientDecision(link.approval_id, { id: link.id, label: link.label }, kind, name, body);
    applied = outcome.applied;
  }
  await logActivity(link.owner_id, { id: null, label: `${name} (client link: ${link.label})` }, {
    action: "links.feedback",
    targetType: "share_link",
    targetId: link.id,
    detail: { summary: kind === "comment" ? (body ?? "").slice(0, 140) : kind === "approved" ? "Approved" : `Asked for changes: ${(body ?? "").slice(0, 120)}` },
  });
  await createNotification({
    user_id: link.owner_id,
    type: "enterprise_update",
    title: kind === "approved" ? `${name} approved on ${link.label}` : kind === "changes_requested" ? `${name} asked for changes on ${link.label}` : `${name} commented on ${link.label}`,
    body: body ?? undefined,
    link: `/agency/collections/${link.collection_id}`,
  });
  return { status: "ok", applied } as const;
}
