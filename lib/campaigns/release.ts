// The delivery agent (campaign_release job), run once the brand approves the
// final cut. Each step is safe to repeat, so a retry after a crash picks up
// where it stopped:
//
//   1. Pay the creator whatever is left: each piece was already paid when it
//      was approved (payApprovedPieces), so usually nothing.
//   2. Record the rights for every approved file (each was recorded when it
//      was approved too; this only fills a gap).
//   3. File the originals in the brand's agency library, under the brand as
//      the client and the campaign as the campaign — private, never listed.
//   4. Unlock the originals: the campaign is delivered.
//   5. Hand non-exclusive work to the creator's storefront agent, and on
//      autopilot schedule the posts.

import { randomBytes } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { loadAgencyAccount } from "@/lib/agency/access";
import { bumpImport, PermanentJobError, type LibraryJob } from "@/lib/agency/jobs";
import { createImport } from "@/lib/agency/library";
import { libraryObjectPath } from "@/lib/agency/media";
import { registerLibraryFile } from "@/lib/agency/ingest";
import { copyObject, LIBRARY_BUCKET } from "@/lib/agency/storage";
import { formatUsd, rightsSummary } from "@/lib/campaigns/catalog";
import { creatorReceives } from "@/lib/campaigns/pricing";
import { brandMade } from "@/lib/campaigns/remixRules";
import {
  DELIVERIES_BUCKET,
  listDeliverables,
  listSubmissions,
  loadBrand,
  loadCampaign,
  loadPayment,
  transitionCampaign,
  updateCampaign,
  type CampaignRow,
  type SubmissionRow,
} from "@/lib/campaigns/data";
import { AGENT_LABELS, brandLink, creatorJobLink, logEvent, notify } from "@/lib/campaigns/events";
import { releasePayout } from "@/lib/campaigns/payments";
import { scheduleAutopilotPosts } from "@/lib/campaigns/posts";
import { queueCampaignJob } from "@/lib/campaigns/queue";

function recordNumber(): string {
  return `KZR-${new Date().getUTCFullYear()}-${randomBytes(4).toString("hex").toUpperCase()}`;
}

function addMonths(from: Date, months: number): Date {
  const next = new Date(from);
  next.setUTCMonth(next.getUTCMonth() + months);
  return next;
}

async function approvedSubmissions(campaign: CampaignRow): Promise<Array<{ submission: SubmissionRow; title: string }>> {
  const [deliverables, submissions] = await Promise.all([listDeliverables(campaign.id), listSubmissions(campaign.id)]);
  const byId = new Map(submissions.map((row) => [row.id, row]));
  return deliverables
    .filter((row) => row.status === "approved" && row.approved_submission_id && byId.has(row.approved_submission_id))
    .map((row) => ({ submission: byId.get(row.approved_submission_id!)!, title: row.title }));
}

/**
 * Each approved piece is the brand's at once (Charles 2026-11-16, paid per piece): its rights are
 * recorded when it's approved. Safe to repeat: a piece already recorded is skipped.
 */
export async function recordApprovedRights(campaign: CampaignRow): Promise<void> {
  const [brand, approved] = await Promise.all([loadBrand(campaign.owner_id, campaign.brand_id), approvedSubmissions(campaign)]);
  if (approved.length > 0) await recordRights(campaign, approved, brand?.name ?? null);
}

async function recordRights(campaign: CampaignRow, approved: Array<{ submission: SubmissionRow }>, brandName: string | null) {
  const starts = new Date();
  // Work the brand's own agent or team made is the brand's for good: no term.
  const termMonths = brandMade(campaign) ? 0 : campaign.rights.term_months;
  const ends = termMonths > 0 ? addMonths(starts, termMonths).toISOString() : null;
  for (const { submission } of approved) {
    const { error } = await supabaseAdmin.from("campaign_rights").insert({
      record_number: recordNumber(),
      campaign_id: campaign.id,
      deliverable_id: submission.deliverable_id,
      submission_id: submission.id,
      brand_user_id: campaign.owner_id,
      creator_id: submission.creator_id,
      brand_name: brandName,
      usage: campaign.rights.usage,
      territory: campaign.rights.territory,
      exclusivity: campaign.rights.exclusivity,
      term_months: termMonths > 0 ? termMonths : null,
      starts_at: starts.toISOString(),
      ends_at: ends,
      file_sha256: submission.sha256,
    });
    // Already recorded on an earlier run.
    if (error && error.code !== "23505") throw new Error(`Could not record the rights: ${error.message}`);
  }
}

/** Agency and enterprise brands get the files in their library, filed by client and campaign. */
async function fileInLibrary(campaign: CampaignRow, approved: Array<{ submission: SubmissionRow; title: string }>, brandName: string | null) {
  const account = await loadAgencyAccount(campaign.owner_id);
  if (!account || account.status !== "active") return 0;

  let importId = campaign.library_import_id;
  if (!importId) {
    const created = await createImport(campaign.owner_id, {
      source: "upload",
      label: `Campaign: ${campaign.name}`,
      keepPrivate: true,
      clientName: brandName,
      campaignName: campaign.name,
    });
    importId = created.id as string;
    await updateCampaign(campaign.id, { library_import_id: importId });
  }

  let filed = 0;
  for (const { submission, title } of approved) {
    const { data: rights } = await supabaseAdmin
      .from("campaign_rights")
      .select("id, library_asset_id")
      .eq("submission_id", submission.id)
      .maybeSingle();
    if (!rights || rights.library_asset_id) continue;

    const ext = submission.file_name.includes(".") ? submission.file_name.slice(submission.file_name.lastIndexOf(".")) : "";
    const fileName = `${title}${ext}`;
    const storagePath = libraryObjectPath(campaign.owner_id, importId, submission.id.slice(0, 8), fileName);
    await copyObject(submission.storage_path, storagePath, DELIVERIES_BUCKET, LIBRARY_BUCKET);
    const outcome = await registerLibraryFile({
      ownerId: campaign.owner_id,
      importId,
      source: "upload",
      sourceRef: `campaign:${campaign.id}:${submission.id}`,
      folderPath: [brandName, campaign.name].filter(Boolean).join("/"),
      fileName,
      mimeType: submission.mime_type,
      sha256: submission.sha256 ?? `campaign-${submission.id}`,
      bytes: submission.size_bytes,
      storagePath,
      isPrivate: true,
    });
    await bumpImport(importId, {
      discovered: 1,
      ingested: outcome.outcome === "ingested" ? 1 : 0,
      duplicate: outcome.outcome === "duplicate" ? 1 : 0,
      bytes: outcome.outcome === "ingested" ? submission.size_bytes : 0,
    });
    await supabaseAdmin.from("campaign_rights").update({ library_asset_id: outcome.assetId }).eq("id", rights.id);
    filed += 1;
  }

  await supabaseAdmin
    .from("library_imports")
    .update({ status: "completed", completed_at: new Date().toISOString() })
    .eq("id", importId)
    .in("status", ["pending", "processing"]);
  return filed;
}

/**
 * Rebuild the creator's track record — campaigns done, on time, approved
 * first time — from the campaigns themselves, now this one is delivered.
 */
async function refreshCreatorRecord(creatorId: string) {
  const { error } = await supabaseAdmin.rpc("refresh_creator_reputation", { p_creator: creatorId });
  if (error) console.error("[campaigns/release] could not refresh the creator's record", error.message);
}

export async function runReleaseJob(job: LibraryJob): Promise<Record<string, unknown>> {
  if (!job.campaign_id) throw new PermanentJobError("Release job has no campaign.");
  const campaign = await loadCampaign(job.campaign_id);
  if (!campaign || campaign.status !== "delivering") return { skipped: "campaign isn't delivering" };
  // Made by the brand's own agent or team: nobody to pay, and the work is the brand's for good.
  const agentMade = brandMade(campaign);
  if (!campaign.creator_id && !agentMade) throw new PermanentJobError("Campaign has no creator.");

  const [payment, brand, approved] = await Promise.all([
    loadPayment(campaign.id),
    loadBrand(campaign.owner_id, campaign.brand_id),
    approvedSubmissions(campaign),
  ]);
  if (approved.length === 0) throw new PermanentJobError("Nothing approved to deliver.");
  const brandName = brand?.name ?? null;

  const payout = payment ? await releasePayout(payment) : "skipped";
  await recordRights(campaign, approved, brandName);
  const filed = await fileInLibrary(campaign, approved, brandName).catch((error) => {
    // The library is a convenience; the files are already the brand's from the campaign page.
    console.error("[campaigns/release] filing in the library failed", error);
    return -1;
  });

  const delivered = await transitionCampaign(campaign.id, "delivering", {
    status: "delivered",
    delivered_at: new Date().toISOString(),
  });
  if (!delivered) return { skipped: "campaign moved on" };
  if (campaign.creator_id) await refreshCreatorRecord(campaign.creator_id);

  await logEvent(campaign.id, {
    actor: "agent",
    actorLabel: AGENT_LABELS.delivery,
    kind: "delivered",
    message: [
      agentMade
        ? `Unlocked ${approved.length} original file${approved.length === 1 ? "" : "s"}. Your agent made them from your own assets, so they're yours to use without limits.`
        : `Unlocked ${approved.length} original file${approved.length === 1 ? "" : "s"} and recorded the rights (${rightsSummary(campaign.rights)}).`,
      filed > 0 ? `Filed them in the library under ${brandName ?? "the client"} › ${campaign.name}.` : null,
      payout === "waiting_for_account" ? "The creator's payment is waiting for them to set up payouts." : null,
    ]
      .filter(Boolean)
      .join(" "),
  });

  // The storefront agent is for a creator's non-exclusive work; a brand's own isn't resold for it.
  if (campaign.rights.exclusivity === "none" && !agentMade) {
    for (const { submission } of approved) {
      await queueCampaignJob({
        kind: "campaign_storefront",
        ownerId: submission.creator_id,
        campaignId: campaign.id,
        dedupeKey: submission.id,
        payload: { submission_id: submission.id },
        kick: false,
      });
    }
  }

  let scheduled = 0;
  if (campaign.autopilot) {
    scheduled = await scheduleAutopilotPosts(delivered).catch((error) => {
      console.error("[campaigns/release] autopilot scheduling failed", error);
      return 0;
    });
  }

  await notify({
    userId: campaign.owner_id,
    campaignId: campaign.id,
    title: `${campaign.name} is delivered`,
    body: [
      agentMade ? "The original files are unlocked." : "The original files are unlocked and the rights are recorded.",
      filed > 0 ? `They're in your library under ${brandName ?? "this client"} › ${campaign.name}.` : null,
      scheduled > 0
        ? `Autopilot scheduled ${scheduled} post${scheduled === 1 ? "" : "s"}.`
        : "Schedule the posts, or download the files and post them yourself.",
      agentMade ? null : "How did the creator do? Rate their work on the campaign page — only brands who hired them can.",
    ]
      .filter(Boolean)
      .join(" "),
    link: brandLink(campaign.id),
    email: { subject: `${campaign.name} is delivered`, action: "Open the campaign" },
  });
  if (campaign.creator_id && (payout === "paid" || payout === "skipped")) {
    await notify({
      userId: campaign.creator_id,
      campaignId: campaign.id,
      title: `${campaign.name}: final cut approved`,
      body: payment
        ? `The brand approved everything: ${formatUsd(creatorReceives(payment))} in all, paid piece by piece as each was approved.`
        : "The brand approved everything.",
      link: creatorJobLink(campaign.id),
      email: { subject: `Approved: ${campaign.name}`, action: "Open the job" },
    });
  }
  return { payout, files: approved.length, filed, scheduled };
}
