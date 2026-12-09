// Getting work from the creator to the brand.
//
//   1. The creator uploads straight into the private bucket through a signed
//      upload URL, or picks something they already made on KAIZORA (Remix
//      Studio output included) — it's copied over.
//   2. The check agent probes it, checks it against the deliverable, and makes
//      the watermarked preview (campaign_preview job).
//   3. The brand reviews the preview: approve, or ask for changes. On
//      autopilot, a file that can't work as this deliverable (wrong shape,
//      cut off) goes back to the creator before the brand sees it.
//   4. Every deliverable approved → the delivery agent releases payment and
//      files (campaign_release job).

import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { PermanentJobError, type LibraryJob } from "@/lib/agency/jobs";
import { baseNameOf, extensionOf, mimeTypeFor, modalityFor, safeObjectName } from "@/lib/agency/media";
import { MAX_IMAGE_BYTES, measureLoudness, probeImageBuffer, probeMediaUrl } from "@/lib/agency/probe";
import {
  copyObject,
  downloadBuffer,
  hashingTap,
  openObjectStream,
  removeObjects,
  remoteSize,
  signedUrl,
  WORKER_URL_TTL_SECONDS,
} from "@/lib/agency/storage";
import { agentChangeRequest, blockingChecks, checkDelivery } from "@/lib/campaigns/checks";
import { DELIVERABLE_STATUS, formatFor } from "@/lib/campaigns/catalog";
import {
  DELIVERIES_BUCKET,
  listDeliverables,
  loadCampaign,
  loadSubmission,
  peopleById,
  transitionCampaign,
  type CampaignRow,
  type DeliverableRow,
  type SubmissionRow,
} from "@/lib/campaigns/data";
import { AGENT_LABELS, brandLink, creatorJobLink, logEvent, notify } from "@/lib/campaigns/events";
import { CampaignActionError } from "@/lib/campaigns/hiring";
import { brandMade, isBorrowedAsset, productionOf } from "@/lib/campaigns/remixRules";
import { renderAudioPreview, renderImagePreview, renderVideoPreview } from "@/lib/campaigns/previewMedia";
import { queueCampaignJob } from "@/lib/campaigns/queue";
import { payApprovedPieces } from "@/lib/campaigns/payments";
import { recordApprovedRights } from "@/lib/campaigns/release";
import { pipeline } from "node:stream/promises";
import { Writable } from "node:stream";

/** Bigger than any social deliverable; the project's storage limit may be lower. */
export const MAX_DELIVERY_BYTES = 5 * 1024 ** 3;

const MARKETPLACE_BUCKET = "assets";

export async function loadDeliverable(campaignId: string, deliverableId: string): Promise<DeliverableRow> {
  const { data } = await supabaseAdmin
    .from("campaign_deliverables")
    .select("*")
    .eq("id", deliverableId)
    .eq("campaign_id", campaignId)
    .maybeSingle();
  if (!data) throw new CampaignActionError("Deliverable not found.", 404);
  return data as DeliverableRow;
}

export function assertOpenForWork(campaign: CampaignRow, deliverable: DeliverableRow) {
  if (campaign.status !== "in_production") throw new CampaignActionError("This job isn't in production.");
  if (deliverable.status === "approved") throw new CampaignActionError("This deliverable is already approved.");
  if (deliverable.status === "checking") {
    throw new CampaignActionError("The last version is still being checked. Wait a moment, then send a new one.");
  }
}

function assertMatchesDeliverable(deliverable: DeliverableRow, fileName: string, mimeType: string | null) {
  const modality = modalityFor(fileName, mimeType);
  if (modality !== deliverable.modality) {
    const wanted = deliverable.modality === "image" ? "a photo" : deliverable.modality === "video" ? "a video" : "an audio file";
    throw new CampaignActionError(`${deliverable.title} needs ${wanted}.`);
  }
}

/** Where a version's original lives. */
function objectPath(campaignId: string, deliverableId: string, fileName: string): string {
  return `${campaignId}/${deliverableId}/${randomUUID()}-${safeObjectName(fileName)}`;
}

export async function createUploadTarget(
  campaign: CampaignRow,
  input: { deliverableId: string; fileName: string; sizeBytes: number; mimeType: string | null },
): Promise<{ path: string; token: string; bucket: string }> {
  const deliverable = await loadDeliverable(campaign.id, input.deliverableId);
  assertOpenForWork(campaign, deliverable);
  const fileName = baseNameOf(String(input.fileName ?? "")).slice(0, 200);
  if (!fileName) throw new CampaignActionError("The file needs a name.");
  if (!(input.sizeBytes > 0) || input.sizeBytes > MAX_DELIVERY_BYTES) {
    throw new CampaignActionError("Files can be up to 5 GB.");
  }
  assertMatchesDeliverable(deliverable, fileName, input.mimeType);

  const path = objectPath(campaign.id, deliverable.id, fileName);
  const { data, error } = await supabaseAdmin.storage.from(DELIVERIES_BUCKET).createSignedUploadUrl(path);
  if (error || !data?.token) throw new Error(`Could not prepare the upload: ${error?.message ?? "no token"}`);
  return { path, token: data.token, bucket: DELIVERIES_BUCKET };
}

async function nextVersion(deliverableId: string): Promise<number> {
  const { data } = await supabaseAdmin
    .from("campaign_submissions")
    .select("version")
    .eq("deliverable_id", deliverableId)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  return Number(data?.version ?? 0) + 1;
}

async function recordSubmission(
  campaign: CampaignRow,
  deliverable: DeliverableRow,
  fields: Pick<SubmissionRow, "source" | "source_asset_id" | "file_name" | "mime_type" | "size_bytes" | "storage_path" | "note">,
  /** Set when an agent made it in the Remix Studio: the agent's name for the activity feed. */
  madeBy: string | null = null,
  /** Set when a teammate made it in-house: who, for the activity feed. */
  inHouseBy: { id: string; name: string } | null = null,
): Promise<SubmissionRow> {
  // On a campaign with no creator the brand is the maker.
  const makerId = campaign.creator_id ?? campaign.owner_id;
  // Earlier versions stay as history; only the newest is reviewed.
  await supabaseAdmin
    .from("campaign_submissions")
    .update({ status: "superseded" })
    .eq("deliverable_id", deliverable.id)
    .in("status", ["processing", "ready"])
    .is("review", null);

  let inserted: SubmissionRow | null = null;
  for (let attempt = 0; attempt < 3 && !inserted; attempt += 1) {
    const { data, error } = await supabaseAdmin
      .from("campaign_submissions")
      .insert({
        campaign_id: campaign.id,
        deliverable_id: deliverable.id,
        creator_id: makerId,
        version: await nextVersion(deliverable.id),
        status: "processing",
        ...fields,
      })
      .select("*")
      .single();
    if (data) inserted = data as SubmissionRow;
    else if (error?.code !== "23505") throw new Error(`Could not record the submission: ${error?.message}`);
  }
  if (!inserted) throw new CampaignActionError("Another version was sent at the same moment. Try again.", 409);

  await supabaseAdmin.from("campaign_deliverables").update({ status: "checking" }).eq("id", deliverable.id);
  await queueCampaignJob({
    kind: "campaign_preview",
    ownerId: makerId,
    campaignId: campaign.id,
    dedupeKey: inserted.id,
    payload: { submission_id: inserted.id },
  });

  if (inHouseBy) {
    await logEvent(campaign.id, {
      actor: "brand",
      actorLabel: inHouseBy.name,
      kind: "submitted",
      message: `Sent version ${inserted.version} of ${deliverable.title} for review.`,
      visibleTo: "brand",
      data: { deliverable_id: deliverable.id, submission_id: inserted.id, author_id: inHouseBy.id },
    });
    return inserted;
  }
  if (madeBy) {
    await logEvent(campaign.id, {
      actor: "agent",
      actorLabel: madeBy,
      kind: "submitted",
      message: `Made version ${inserted.version} of ${deliverable.title} in the Remix Studio and sent it for review.`,
      data: { deliverable_id: deliverable.id, submission_id: inserted.id },
    });
    return inserted;
  }
  const name = (await peopleById([makerId])).get(makerId)?.display_name ?? "The creator";
  await logEvent(campaign.id, {
    actor: "creator",
    actorLabel: name,
    kind: "submitted",
    message: `Sent version ${inserted.version} of ${deliverable.title}.`,
    data: { deliverable_id: deliverable.id, submission_id: inserted.id },
  });
  return inserted;
}

/** The browser finished uploading: record the version and start the checks. */
export async function submitUpload(
  campaign: CampaignRow,
  input: { deliverableId: string; path: string; fileName: string; mimeType: string | null; note: string | null },
  /** inHouseBy: the teammate who made it, on an in-house campaign (inHouse.ts). */
  options: { inHouseBy?: { id: string; name: string } } = {},
): Promise<SubmissionRow> {
  const deliverable = await loadDeliverable(campaign.id, input.deliverableId);
  assertOpenForWork(campaign, deliverable);
  const prefix = `${campaign.id}/${deliverable.id}/`;
  if (typeof input.path !== "string" || !input.path.startsWith(prefix) || input.path.includes("..")) {
    throw new CampaignActionError("That upload doesn't belong to this deliverable.");
  }
  const fileName = baseNameOf(input.fileName || input.path).slice(0, 200);
  assertMatchesDeliverable(deliverable, fileName, input.mimeType);

  let size: number;
  try {
    size = await remoteSize(await signedUrl(input.path, 600, DELIVERIES_BUCKET));
  } catch {
    throw new CampaignActionError("The upload didn't arrive. Try sending the file again.");
  }

  return recordSubmission(campaign, deliverable, {
    source: "upload",
    source_asset_id: null,
    file_name: fileName,
    mime_type: mimeTypeFor(fileName, input.mimeType),
    size_bytes: size,
    storage_path: input.path,
    note: input.note?.trim().slice(0, 1000) || null,
  }, null, options.inHouseBy ?? null);
}

/**
 * Deliver something the creator already made on KAIZORA — an upload or a
 * Remix Studio result. Only their own work: a remix built on another
 * creator's asset isn't theirs to sell to a brand.
 */
export async function submitAsset(
  campaign: CampaignRow,
  creatorId: string,
  input: { deliverableId: string; assetId: string; note: string | null },
  options: { madeBy?: string | null } = {},
): Promise<SubmissionRow> {
  const deliverable = await loadDeliverable(campaign.id, input.deliverableId);
  assertOpenForWork(campaign, deliverable);

  const { data: asset } = await supabaseAdmin
    .from("assets")
    .select("id, owner_id, title, content_type, storage_path, origin_creator_id, root_creator_id, upstream_royalty_required")
    .eq("id", input.assetId)
    .maybeSingle();
  if (!asset || asset.owner_id !== creatorId || !asset.storage_path) {
    throw new CampaignActionError("Choose one of your own assets.", 404);
  }
  if (isBorrowedAsset(asset, creatorId)) {
    throw new CampaignActionError("This one is built on another creator's work, so it can't be delivered to a brand.");
  }

  const ext = extensionOf(asset.storage_path) || "bin";
  const title = String(asset.title ?? "delivery").replace(/[\\/]/g, " ").slice(0, 120) || "delivery";
  const fileName = `${title}.${ext}`;
  assertMatchesDeliverable(deliverable, fileName, null);

  const path = objectPath(campaign.id, deliverable.id, fileName);
  await copyObject(asset.storage_path, path, MARKETPLACE_BUCKET, DELIVERIES_BUCKET);
  const size = await remoteSize(await signedUrl(path, 600, DELIVERIES_BUCKET)).catch(() => 0);

  return recordSubmission(campaign, deliverable, {
    source: "kaizora_asset",
    source_asset_id: asset.id,
    file_name: fileName,
    mime_type: mimeTypeFor(fileName, null),
    size_bytes: size,
    storage_path: path,
    note: input.note?.trim().slice(0, 1000) || null,
  }, options.madeBy ?? null);
}

/** SHA-256 of a stored original, read as a stream (the rights record carries it). */
async function sha256Of(path: string): Promise<string> {
  const { stream } = await openObjectStream(path, DELIVERIES_BUCKET);
  const { tap, result } = hashingTap();
  await pipeline(
    stream,
    tap,
    new Writable({
      write(_chunk, _encoding, callback) {
        callback();
      },
    }),
  );
  return result().sha256;
}

// ── Check agent (campaign_preview job) ──────────────────────────────────────

export async function runPreviewJob(job: LibraryJob): Promise<Record<string, unknown>> {
  const submissionId = String(job.payload.submission_id ?? "");
  const submission = await loadSubmission(submissionId);
  if (!submission) return { skipped: "submission gone" };
  if (submission.status !== "processing") return { skipped: `already ${submission.status}` };

  const [campaign, deliverables] = await Promise.all([
    loadCampaign(submission.campaign_id),
    listDeliverables(submission.campaign_id),
  ]);
  const deliverable = deliverables.find((row) => row.id === submission.deliverable_id);
  const format = formatFor(deliverable?.format);
  if (!campaign || !deliverable || !format) throw new PermanentJobError("Campaign or deliverable missing.");

  const modality = modalityFor(submission.file_name, submission.mime_type);
  const url = await signedUrl(submission.storage_path, WORKER_URL_TTL_SECONDS, DELIVERIES_BUCKET);
  const size = submission.size_bytes || (await remoteSize(url));

  let probe;
  let imageBuffer: Buffer | null = null;
  if (modality === "image") {
    if (size > MAX_IMAGE_BYTES) throw new PermanentJobError("Photos can be up to 200 MB.");
    imageBuffer = await downloadBuffer(submission.storage_path, MAX_IMAGE_BYTES, DELIVERIES_BUCKET);
    probe = await probeImageBuffer(imageBuffer);
  } else {
    probe = await probeMediaUrl(url, size, extensionOf(submission.file_name) || null);
  }
  const loudness = modality !== "image" && probe.facts.parsed
    ? await measureLoudness(submission.storage_path, DELIVERIES_BUCKET).catch(() => null)
    : null;

  const checks = checkDelivery(format, {
    modality: modality === "image" || modality === "video" || modality === "audio" ? modality : "other",
    width: probe.width,
    height: probe.height,
    durationSeconds: probe.durationSeconds,
    facts: probe.facts,
    loudness,
  });

  // A preview only for a file that opens and is the right kind of media.
  let rendered: { previewPath: string | null; thumbnailPath: string | null } = { previewPath: null, thumbnailPath: null };
  const unusable = checks.some((check) => check.issue === "unreadable" || check.issue === "wrong_media");
  // The watermark protects a creator's work until it is paid for. What the brand's own agent or team made
  // has nobody to protect: no mark (Charles 2026-11-16).
  const watermark = !brandMade(campaign);
  if (!unusable) {
    try {
      if (modality === "image" && imageBuffer) rendered = await renderImagePreview(submission.storage_path, imageBuffer, watermark);
      else if (modality === "video") {
        rendered = await renderVideoPreview(submission.storage_path, {
          width: probe.width,
          height: probe.height,
          durationSeconds: probe.durationSeconds,
          hasAudio: probe.facts.hasAudioStream !== false,
        }, watermark);
      } else if (modality === "audio") rendered = await renderAudioPreview(submission.storage_path, probe.durationSeconds, watermark);
    } catch (error) {
      if (job.attempts < job.max_attempts) throw error;
      console.error("[campaigns/preview] preview failed for good", error);
      checks.push({ issue: "unreadable", blocking: true, detail: "We couldn't make a preview of this file. Export it again and re-upload." });
    }
  }

  const sha256 = await sha256Of(submission.storage_path).catch(() => null);
  const { data: updated } = await supabaseAdmin
    .from("campaign_submissions")
    .update({
      status: "ready",
      // From now the brand has its review days; then it is approved automatically (cancellationRules.ts).
      ready_at: new Date().toISOString(),
      width: probe.width,
      height: probe.height,
      duration_seconds: probe.durationSeconds,
      checks,
      preview_path: rendered.previewPath,
      thumbnail_path: rendered.thumbnailPath,
      sha256,
      size_bytes: size,
    })
    .eq("id", submission.id)
    .eq("status", "processing")
    .select("*")
    .maybeSingle();
  if (!updated) return { skipped: "submission changed" };

  const blocking = blockingChecks(checks);
  const sendBack = blocking.length > 0 && (campaign.autopilot || !rendered.previewPath);
  if (sendBack) {
    const note = agentChangeRequest(checks);
    await supabaseAdmin
      .from("campaign_submissions")
      .update({ review: "agent_changes_requested", review_notes: note, reviewed_at: new Date().toISOString() })
      .eq("id", submission.id);
    await supabaseAdmin.from("campaign_deliverables").update({ status: "changes_requested" }).eq("id", deliverable.id);
    const production = productionOf(campaign);
    const agentMade = production === "agent";
    await logEvent(campaign.id, {
      actor: "agent",
      actorLabel: AGENT_LABELS.check,
      kind: "agent_changes_requested",
      message: `${production !== "creator" ? `${deliverable.title} v${submission.version} can't be used as it is` : `Sent ${deliverable.title} v${submission.version} back to the creator`}: ${blocking.map((check) => check.detail).join(" ")}`,
      data: { submission_id: submission.id },
    });
    await notify(
      agentMade
        ? {
            userId: campaign.owner_id,
            campaignId: campaign.id,
            title: `${deliverable.title} needs another try`,
            body: `${note}\n\nSend it to the agent again from the campaign page.`,
            link: brandLink(campaign.id),
          }
        : production === "team"
        ? {
            userId: campaign.maker_id ?? campaign.owner_id,
            campaignId: campaign.id,
            title: `${deliverable.title} needs a fix before review`,
            body: `${note}\n\nUpload a new version on the campaign page.`,
            link: brandLink(campaign.id),
            email: { subject: `Fix needed: ${deliverable.title}`, action: "Open the campaign" },
          }
        : {
            userId: submission.creator_id,
            campaignId: campaign.id,
            title: `${deliverable.title} needs a fix before review`,
            body: note,
            link: creatorJobLink(campaign.id),
            email: { subject: `Fix needed: ${deliverable.title}`, action: "Open the job" },
          },
    );
    return { checks: checks.length, sent_back: true };
  }

  await supabaseAdmin.from("campaign_deliverables").update({ status: "in_review" }).eq("id", deliverable.id);
  await logEvent(campaign.id, {
    actor: "agent",
    actorLabel: AGENT_LABELS.check,
    kind: "checked",
    message: checks.length === 0
      ? `Checked ${deliverable.title} v${submission.version}: fits the format. Ready for review.`
      : `Checked ${deliverable.title} v${submission.version}: ${checks.map((check) => check.detail).join(" ")}`,
    data: { submission_id: submission.id },
  });
  await notify({
    userId: campaign.owner_id,
    campaignId: campaign.id,
    title: `New delivery to review: ${deliverable.title}`,
    body: `Version ${submission.version} for ${campaign.name} is ready. Approve it, or ask for changes.`,
    link: brandLink(campaign.id),
    email: { subject: `Review ${deliverable.title} for ${campaign.name}`, action: "Review it" },
  });
  return { checks: checks.length, sent_back: false };
}

// ── Brand review ────────────────────────────────────────────────────────────

export type ReviewDecision = "approve" | "changes";

export async function reviewSubmission(
  campaign: CampaignRow,
  submissionId: string,
  decision: ReviewDecision,
  notes: string | null,
  /** "system": approved automatically after the review days passed with no answer. */
  by: "brand" | "system" = "brand",
): Promise<{ deliverableStatus: string; allApproved: boolean }> {
  if (campaign.status !== "in_production") throw new CampaignActionError("This campaign isn't in review.");
  const submission = await loadSubmission(submissionId);
  if (!submission || submission.campaign_id !== campaign.id) throw new CampaignActionError("Delivery not found.", 404);
  const deliverable = await loadDeliverable(campaign.id, submission.deliverable_id);
  if (submission.status !== "ready" || deliverable.status !== "in_review" || submission.review) {
    throw new CampaignActionError("This version isn't waiting for review.");
  }
  const cleanNotes = notes?.trim().slice(0, 2000) || null;
  const production = productionOf(campaign);
  const agentMade = production === "agent";
  const ownWork = brandMade(campaign);
  // In-house: the teammate making it hears about every decision, like a creator does.
  const maker = production === "team" ? campaign.maker_id ?? null : null;
  if (decision === "changes" && !cleanNotes) {
    throw new CampaignActionError(ownWork ? "Say what should change." : "Tell the creator what to change.");
  }

  const reviewedAt = new Date().toISOString();
  const { data: marked } = await supabaseAdmin
    .from("campaign_submissions")
    .update({
      review: decision === "approve" ? "approved" : "changes_requested",
      review_notes: cleanNotes,
      reviewed_at: reviewedAt,
    })
    .eq("id", submission.id)
    .is("review", null)
    .select("id")
    .maybeSingle();
  if (!marked) throw new CampaignActionError("Someone already reviewed this version.", 409);

  if (decision === "changes") {
    const rounds = deliverable.revision_count + 1;
    await supabaseAdmin
      .from("campaign_deliverables")
      .update({ status: "changes_requested", revision_count: rounds })
      .eq("id", deliverable.id);
    const over = rounds > campaign.revisions_included;
    await logEvent(campaign.id, {
      actor: "brand",
      kind: "changes_requested",
      message: ownWork
        ? `Asked for changes to ${deliverable.title}.`
        : `Asked for changes to ${deliverable.title} (round ${rounds} of ${campaign.revisions_included}${over ? ", beyond what was agreed" : ""}).`,
      data: { submission_id: submission.id, notes: cleanNotes },
    });
    // The route sends an agent-made version back to the agent (reviseRemixRun).
    if (agentMade) return { deliverableStatus: "changes_requested", allApproved: false };
    if (production === "team") {
      if (maker) {
        await notify({
          userId: maker,
          campaignId: campaign.id,
          title: `Changes requested: ${deliverable.title}`,
          body: `${cleanNotes}\n\nUpload a new version on the campaign page.`,
          link: brandLink(campaign.id),
          email: { subject: `Changes requested on ${deliverable.title}`, action: "Open the campaign" },
        });
      }
      return { deliverableStatus: "changes_requested", allApproved: false };
    }
    await notify({
      userId: submission.creator_id,
      campaignId: campaign.id,
      title: `Changes requested: ${deliverable.title}`,
      body: `${cleanNotes}${over ? `\n\nThis is beyond the ${campaign.revisions_included} round(s) agreed — it's your call whether to take it on.` : ""}`,
      link: creatorJobLink(campaign.id),
      email: { subject: `Changes requested on ${deliverable.title}`, action: "Open the job" },
    });
    return { deliverableStatus: "changes_requested", allApproved: false };
  }

  await supabaseAdmin
    .from("campaign_deliverables")
    .update({ status: "approved", approved_submission_id: submission.id, approved_at: reviewedAt })
    .eq("id", deliverable.id);
  // Paid and the brand's as soon as it's approved, like a Fiverr milestone (Charles 2026-11-16): the
  // creator gets this piece's share now, and the brand its original under the agreed rights. Never
  // blocks the approval: the sweep retries a payout, and the final release pays anything left.
  await payApprovedPieces(campaign).catch((error) => console.error("[campaigns/deliveries] piece payout failed", error));
  await recordApprovedRights(campaign).catch((error) => console.error("[campaigns/deliveries] rights record failed", error));
  await logEvent(campaign.id, {
    actor: by,
    kind: by === "system" ? "auto_approved" : "approved",
    message: by === "system"
      ? `Approved ${deliverable.title} (version ${submission.version}) automatically: it waited for a review past the review time.`
      : `Approved ${deliverable.title} (version ${submission.version}).`,
    data: { submission_id: submission.id },
  });

  const remaining = (await listDeliverables(campaign.id)).filter((row) => row.status !== "approved");
  if (remaining.length > 0) {
    if (agentMade) return { deliverableStatus: "approved", allApproved: false };
    if (production === "team") {
      if (maker) {
        await notify({
          userId: maker,
          campaignId: campaign.id,
          title: `${deliverable.title} approved`,
          body: `${remaining.length} to go: ${remaining.map((row) => `${row.title} (${DELIVERABLE_STATUS[row.status].label.toLowerCase()})`).join(", ")}.`,
          link: brandLink(campaign.id),
        });
      }
      return { deliverableStatus: "approved", allApproved: false };
    }
    await notify({
      userId: submission.creator_id,
      campaignId: campaign.id,
      title: `${deliverable.title} approved`,
      body: `${remaining.length} deliverable${remaining.length === 1 ? "" : "s"} to go: ${remaining.map((row) => `${row.title} (${DELIVERABLE_STATUS[row.status].label.toLowerCase()})`).join(", ")}.`,
      link: creatorJobLink(campaign.id),
    });
    return { deliverableStatus: "approved", allApproved: false };
  }

  // That was the final cut.
  const moved = await transitionCampaign(campaign.id, "in_production", { status: "delivering" });
  if (moved) {
    await logEvent(campaign.id, {
      actor: by,
      kind: "final_cut_approved",
      message: ownWork ? "Approved the final cut. Unlocking the original files." : "Approved the final cut. Every piece is paid; delivering the campaign.",
    });
    await queueCampaignJob({
      kind: "campaign_release",
      ownerId: campaign.owner_id,
      campaignId: campaign.id,
      dedupeKey: campaign.id,
      maxAttempts: 5,
    });
  }
  return { deliverableStatus: "approved", allApproved: true };
}

/** Clean up a version's objects (original, preview, thumbnail). */
export async function removeSubmissionObjects(submission: SubmissionRow): Promise<void> {
  await removeObjects(
    [submission.storage_path, submission.preview_path, submission.thumbnail_path].filter(Boolean) as string[],
    DELIVERIES_BUCKET,
  );
}
