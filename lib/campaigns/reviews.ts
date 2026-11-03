// Brand reviews of the creator they hired.
//
// The brand that paid for and approved a campaign reviews it once, after
// delivery; it can change its review for REVIEW_EDIT_DAYS. The creator can
// reply once, in public. Agents never write reviews, autopilot or not. What
// the ratings feed into — levels, the matching agent's track-record points —
// is in reputation.ts; the database rebuilds the creator's record whenever a
// review is written (refresh_creator_reputation).

import { supabaseAdmin } from "@/lib/supabaseServer";
import { formatFor } from "@/lib/campaigns/catalog";
import {
  listDeliverables,
  listSubmissions,
  loadBrand,
  peopleById,
  type CampaignRow,
} from "@/lib/campaigns/data";
import { brandLink, creatorJobLink, logEvent, notify } from "@/lib/campaigns/events";
import { CampaignActionError } from "@/lib/campaigns/hiring";
import { REVIEW_REPLY_MAX, type ReviewInput } from "@/lib/campaigns/reputation";

export const REVIEW_EDIT_DAYS = 14;
const REVIEWABLE = new Set(["delivered", "completed"]);

export interface ReviewFacts {
  on_time: boolean;
  deliverables: number;
  approved_first_time: number;
  change_rounds: number;
  formats: string[];
  niches: string[];
}

export interface ReviewRow extends ReviewInput {
  id: string;
  campaign_id: string;
  creator_id: string;
  reviewer_id: string;
  brand_name: string | null;
  facts: Partial<ReviewFacts>;
  creator_reply: string | null;
  creator_replied_at: string | null;
  created_at: string;
  updated_at: string;
}

/** A review as anyone may see it: the brand is named only if it allowed that. */
export interface PublicReview {
  id: string;
  brand: string | null;
  overall: number;
  quality: number;
  communication: number;
  brief_fit: number;
  would_hire_again: boolean;
  comment: string | null;
  facts: Partial<ReviewFacts>;
  creator_reply: string | null;
  creator_replied_at: string | null;
  created_at: string;
}

export function publicReview(row: ReviewRow): PublicReview {
  return {
    id: row.id,
    brand: row.show_brand ? row.brand_name : null,
    overall: row.overall,
    quality: row.quality,
    communication: row.communication,
    brief_fit: row.brief_fit,
    would_hire_again: row.would_hire_again,
    comment: row.comment,
    facts: row.facts ?? {},
    creator_reply: row.creator_reply,
    creator_replied_at: row.creator_replied_at,
    created_at: row.created_at,
  };
}

export function editableUntil(row: Pick<ReviewRow, "created_at">): string {
  return new Date(Date.parse(row.created_at) + REVIEW_EDIT_DAYS * 86_400_000).toISOString();
}

export function canReview(campaign: Pick<CampaignRow, "status" | "creator_id">): boolean {
  return REVIEWABLE.has(campaign.status) && Boolean(campaign.creator_id);
}

/** Null when there's no review — or the reviews table isn't there yet (migration not run). */
export async function loadCampaignReview(campaignId: string): Promise<ReviewRow | null> {
  const { data, error } = await supabaseAdmin.from("campaign_reviews").select("*").eq("campaign_id", campaignId).maybeSingle();
  if (error) {
    console.error("[campaigns/reviews] load failed", error.message);
    return null;
  }
  return (data as ReviewRow | null) ?? null;
}

export async function creatorReviews(creatorId: string, limit = 50): Promise<PublicReview[]> {
  const { data, error } = await supabaseAdmin
    .from("campaign_reviews")
    .select("*")
    .eq("creator_id", creatorId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) {
    console.error("[campaigns/reviews] list failed", error.message);
    return [];
  }
  return ((data ?? []) as ReviewRow[]).map(publicReview);
}

/** What KAIZORA measured on this job, kept with the review. */
async function jobFacts(campaign: CampaignRow): Promise<ReviewFacts> {
  const [deliverables, submissions] = await Promise.all([listDeliverables(campaign.id), listSubmissions(campaign.id)]);
  const approved = deliverables.filter((row) => row.status === "approved");
  const askedForChanges = new Set(
    submissions.filter((row) => row.review === "changes_requested").map((row) => row.deliverable_id),
  );
  const formatCounts = new Map<string, number>();
  for (const row of approved) {
    const label = formatFor(row.format)?.label ?? row.title;
    formatCounts.set(label, (formatCounts.get(label) ?? 0) + 1);
  }
  const deliveredAt = campaign.delivered_at ? Date.parse(campaign.delivered_at) : Date.now();
  return {
    on_time: !campaign.due_date || deliveredAt <= Date.parse(`${campaign.due_date}T23:59:59Z`),
    deliverables: approved.length,
    approved_first_time: approved.filter((row) => !askedForChanges.has(row.id)).length,
    change_rounds: approved.reduce((sum, row) => sum + (row.revision_count ?? 0), 0),
    formats: Array.from(formatCounts, ([label, count]) => (count > 1 ? `${count} × ${label}` : label)),
    niches: campaign.niches ?? [],
  };
}

export async function submitReview(campaign: CampaignRow, reviewerId: string, input: ReviewInput): Promise<ReviewRow> {
  if (!canReview(campaign) || !campaign.creator_id) {
    throw new CampaignActionError("You can review the creator once the campaign is delivered.");
  }
  if (campaign.owner_id !== reviewerId) throw new CampaignActionError("Only the brand that ran this campaign can review it.", 403);

  const existing = await loadCampaignReview(campaign.id);
  if (existing && Date.now() > Date.parse(editableUntil(existing))) {
    throw new CampaignActionError(`Reviews can be changed for ${REVIEW_EDIT_DAYS} days after they're written.`);
  }

  const [brand, facts] = await Promise.all([loadBrand(campaign.owner_id, campaign.brand_id), jobFacts(campaign)]);
  const { data, error } = await supabaseAdmin
    .from("campaign_reviews")
    .upsert(
      {
        campaign_id: campaign.id,
        creator_id: campaign.creator_id,
        reviewer_id: reviewerId,
        brand_name: brand?.name ?? null,
        ...input,
        facts,
      },
      { onConflict: "campaign_id" },
    )
    .select("*")
    .single();
  if (error) throw new Error(`Could not save the review: ${error.message}`);
  const review = data as ReviewRow;

  const people = await peopleById([campaign.creator_id]);
  const creatorName = people.get(campaign.creator_id)?.display_name ?? "the creator";
  await logEvent(campaign.id, {
    actor: "brand",
    kind: existing ? "review_updated" : "reviewed",
    message: `${existing ? "Updated the review of" : "Reviewed"} ${creatorName}: ${input.overall} out of 5.`,
    visibleTo: "both",
  });
  if (!existing) {
    await notify({
      userId: campaign.creator_id,
      campaignId: campaign.id,
      title: `${brand?.name ?? "The brand"} reviewed your work on ${campaign.name}`,
      body: `${input.overall} out of 5${input.would_hire_again ? ", and they'd hire you again" : ""}. It's on your campaign profile now, and you can reply once.`,
      link: creatorJobLink(campaign.id),
    });
  }
  return review;
}

export async function replyToReview(campaign: CampaignRow, creatorId: string, reply: string | null): Promise<ReviewRow> {
  if (campaign.creator_id !== creatorId) throw new CampaignActionError("Only the creator who did this job can reply.", 403);
  const text = (reply ?? "").trim().slice(0, REVIEW_REPLY_MAX);
  if (!text) throw new CampaignActionError("Write a reply first.");
  const review = await loadCampaignReview(campaign.id);
  if (!review) throw new CampaignActionError("There's no review to reply to yet.");
  if (review.creator_reply) throw new CampaignActionError("You've already replied to this review.");

  const { data, error } = await supabaseAdmin
    .from("campaign_reviews")
    .update({ creator_reply: text, creator_replied_at: new Date().toISOString() })
    .eq("id", review.id)
    .is("creator_reply", null)
    .select("*")
    .maybeSingle();
  if (error) throw new Error(`Could not save the reply: ${error.message}`);
  if (!data) throw new CampaignActionError("You've already replied to this review.");

  await logEvent(campaign.id, {
    actor: "creator",
    kind: "review_reply",
    message: "Replied to the review.",
    visibleTo: "both",
  });
  await notify({
    userId: campaign.owner_id,
    campaignId: campaign.id,
    title: `The creator replied to your review of ${campaign.name}`,
    body: text.length > 140 ? `${text.slice(0, 137)}…` : text,
    link: brandLink(campaign.id),
  });
  return data as ReviewRow;
}
