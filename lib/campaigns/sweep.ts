// What the scheduler checks on every run, and what happens when a campaign
// agent's job fails for good. Each check is a small indexed query, so the
// every-minute run stays cheap.

import { supabaseAdmin } from "@/lib/supabaseServer";
import type { LibraryJob } from "@/lib/agency/jobs";
import { normalizeBrief } from "@/lib/campaigns/brief";
import { briefContextFor } from "@/lib/campaigns/agents";
import {
  loadBrand,
  loadCampaign,
  loadSubmission,
  transitionCampaign,
  updateCampaign,
  type PaymentRow,
} from "@/lib/campaigns/data";
import { AGENT_LABELS, brandLink, creatorJobLink, logEvent, notify } from "@/lib/campaigns/events";
import { expireRequests } from "@/lib/campaigns/hiring";
import { releasePayout, retryPiecePayouts } from "@/lib/campaigns/payments";
import { sweepDuePosts } from "@/lib/campaigns/posts";
import { queueCampaignJob } from "@/lib/campaigns/queue";
import { sweepRemixRuns } from "@/lib/campaigns/remix";
import { autoApproveDeliveries, sweepCancellations } from "@/lib/campaigns/cancellations";
import { refreshPostMetrics } from "@/lib/campaigns/postMetrics";

const HOUR = 3_600_000;

async function retryPayouts(): Promise<number> {
  const { data } = await supabaseAdmin
    .from("campaign_payments")
    .select("*")
    .eq("status", "paid")
    .in("payout_status", ["waiting_for_account", "failed"])
    .lt("updated_at", new Date(Date.now() - HOUR).toISOString())
    .limit(20);
  let paid = 0;
  for (const payment of (data ?? []) as PaymentRow[]) {
    if ((await releasePayout(payment)) === "paid") paid += 1;
  }
  return paid;
}

/** The day before (and the day of) the due date, once each. */
async function dueDateReminders(): Promise<number> {
  const tomorrow = new Date(Date.now() + 24 * HOUR).toISOString().slice(0, 10);
  const { data } = await supabaseAdmin
    .from("campaigns")
    .select("id, name, creator_id, due_date, reminded_at")
    .eq("status", "in_production")
    .not("due_date", "is", null)
    .lte("due_date", tomorrow)
    .or(`reminded_at.is.null,reminded_at.lt.${new Date(Date.now() - 20 * HOUR).toISOString()}`)
    .limit(50);
  let sent = 0;
  for (const campaign of data ?? []) {
    if (!campaign.creator_id) continue;
    const { count } = await supabaseAdmin
      .from("campaign_deliverables")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", campaign.id)
      .in("status", ["todo", "changes_requested"]);
    await updateCampaign(campaign.id, { reminded_at: new Date().toISOString() });
    if (!count) continue;
    const overdue = campaign.due_date < new Date().toISOString().slice(0, 10);
    await notify({
      userId: campaign.creator_id,
      campaignId: campaign.id,
      title: overdue ? `${campaign.name} is overdue` : `${campaign.name} is due soon`,
      body: `${count} deliverable${count === 1 ? "" : "s"} still to send (due ${campaign.due_date}).`,
      link: creatorJobLink(campaign.id),
      email: { subject: overdue ? `Overdue: ${campaign.name}` : `Due soon: ${campaign.name}`, action: "Open the job" },
    });
    sent += 1;
  }
  return sent;
}

/** Campaigns nobody fit yet: look again once a day. Releases that stalled: run again. */
async function restartStalled(): Promise<number> {
  let restarted = 0;
  const { data: waiting } = await supabaseAdmin
    .from("campaigns")
    .select("id, owner_id")
    .eq("status", "matching")
    .in("status_detail", ["no_candidates", "match_failed"])
    .lt("updated_at", new Date(Date.now() - 24 * HOUR).toISOString())
    .limit(20);
  for (const campaign of waiting ?? []) {
    await updateCampaign(campaign.id, { status_detail: null });
    if (await queueCampaignJob({ kind: "campaign_match", ownerId: campaign.owner_id, campaignId: campaign.id, dedupeKey: campaign.id, kick: false })) {
      restarted += 1;
    }
  }

  const { data: delivering } = await supabaseAdmin
    .from("campaigns")
    .select("id, owner_id")
    .eq("status", "delivering")
    .lt("updated_at", new Date(Date.now() - 30 * 60_000).toISOString())
    .limit(20);
  for (const campaign of delivering ?? []) {
    if (await queueCampaignJob({ kind: "campaign_release", ownerId: campaign.owner_id, campaignId: campaign.id, dedupeKey: campaign.id, maxAttempts: 5, kick: false })) {
      restarted += 1;
    }
  }
  return restarted;
}

export async function scheduleCampaignSweep(): Promise<Record<string, number>> {
  const run = async (label: string, step: () => Promise<number>) => {
    try {
      return await step();
    } catch (error) {
      console.error(`[campaigns/sweep] ${label} failed`, error);
      return 0;
    }
  };
  return {
    expired: await run("expire requests", expireRequests),
    posts: await run("due posts", sweepDuePosts),
    payouts: await run("payouts", retryPayouts),
    // Pieces paid as they are approved: a missing payout account or a failed transfer is tried again.
    piecePayouts: await run("piece payouts", retryPiecePayouts),
    reminders: await run("reminders", dueDateReminders),
    restarted: await run("restart stalled", restartStalled),
    remix: await run("remix runs", sweepRemixRuns),
    // No answer to a cancellation request in time accepts it; a delivery nobody reviews is approved.
    cancellations: await run("cancellation answers", sweepCancellations),
    autoApproved: await run("auto-approve deliveries", autoApproveDeliveries),
    // How posted pieces are doing on the platforms (creative performance feedback).
    metrics: await run("post metrics", () => refreshPostMetrics()),
  };
}

/** A campaign job used its last attempt: leave the campaign somewhere a person can act. */
export async function campaignJobFailed(job: LibraryJob, message: string): Promise<void> {
  switch (job.kind) {
    case "campaign_brief": {
      const campaign = job.campaign_id ? await loadCampaign(job.campaign_id) : null;
      if (!campaign) return;
      const brand = await loadBrand(campaign.owner_id, campaign.brand_id);
      const moved = await transitionCampaign(campaign.id, "drafting_brief", {
        status: "brief_review",
        brief: normalizeBrief(null, briefContextFor(campaign, brand)),
        status_detail: "The brief agent couldn't finish this one. Fill in the brief below, then approve it.",
      });
      if (moved) {
        await notify({
          userId: campaign.owner_id,
          campaignId: campaign.id,
          title: `Finish the brief for ${campaign.name}`,
          body: "The brief agent couldn't draft it, so it's ready for you to fill in.",
          link: brandLink(campaign.id),
        });
      }
      return;
    }
    case "campaign_match": {
      if (!job.campaign_id) return;
      await updateCampaign(job.campaign_id, { status_detail: "match_failed" });
      await logEvent(job.campaign_id, {
        actor: "agent",
        actorLabel: AGENT_LABELS.matching,
        kind: "match_failed",
        message: "Couldn't finish finding creators. Try again, or I'll retry tomorrow.",
        visibleTo: "brand",
      });
      return;
    }
    case "campaign_preview": {
      const submission = await loadSubmission(String(job.payload.submission_id ?? ""));
      if (!submission || submission.status !== "processing") return;
      await supabaseAdmin
        .from("campaign_submissions")
        .update({
          status: "failed",
          status_detail: message.slice(0, 500),
          review: "agent_changes_requested",
          review_notes: "We couldn't process this file. Export it again and re-upload.",
          reviewed_at: new Date().toISOString(),
        })
        .eq("id", submission.id);
      await supabaseAdmin.from("campaign_deliverables").update({ status: "changes_requested" }).eq("id", submission.deliverable_id);
      await notify({
        userId: submission.creator_id,
        campaignId: submission.campaign_id,
        title: "We couldn't process your upload",
        body: "Export the file again and re-upload it.",
        link: creatorJobLink(submission.campaign_id),
        email: { subject: "Re-upload needed", action: "Open the job" },
      });
      return;
    }
    case "campaign_release": {
      if (!job.campaign_id) return;
      await logEvent(job.campaign_id, {
        actor: "agent",
        actorLabel: AGENT_LABELS.delivery,
        kind: "release_delayed",
        message: "Releasing the files is taking longer than usual. It retries on its own.",
        visibleTo: "brand",
      });
      return;
    }
    case "campaign_storefront": {
      await supabaseAdmin
        .from("campaign_storefront_drafts")
        .upsert(
          {
            submission_id: String(job.payload.submission_id ?? ""),
            creator_id: job.owner_id,
            campaign_id: job.campaign_id,
            status: "failed",
            reason: message.slice(0, 300),
          },
          { onConflict: "submission_id" },
        )
        .then(({ error }) => {
          if (error) console.error("[campaigns/sweep] storefront failure not recorded", error.message);
        });
      return;
    }
    case "campaign_post": {
      const postId = String(job.payload.post_id ?? "");
      await supabaseAdmin
        .from("campaign_posts")
        .update({ status: "failed", error: message.slice(0, 500) })
        .eq("id", postId)
        .in("status", ["scheduled", "posting"]);
      return;
    }
    default:
      return;
  }
}
