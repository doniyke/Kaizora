// The storefront agent: campaign work a creator may also sell.
//
// Only when the brand bought non-exclusive rights, and never with the brand
// in it — the agent looks at the file and holds back anything showing a
// logo, packaging or a brand name. Audio is held back too: a voiceover made
// for a brand nearly always names it. What passes gets a drafted listing
// (title, description, tags, price) the creator can publish to their
// storefront in one click; nothing is listed without them.

import { supabaseAdmin } from "@/lib/supabaseServer";
import { buildCommerceIntakePrompt, type CommerceIntakeResult } from "@/lib/ai/commerceIntake";
import { generateText, loadModelConnection, type MediaPart } from "@/lib/ai/modelGateway";
import { moderateAndPublish } from "@/lib/assetModeration";
import { deleteAssetCascade } from "@/lib/deleteAssetCascade";
import { extractJsonObject } from "@/lib/agency/classification";
import type { LibraryJob } from "@/lib/agency/jobs";
import { suggestedPriceCents } from "@/lib/agency/listingRules";
import { imageForModel, videoFrames } from "@/lib/agency/probe";
import { copyObject, downloadBuffer } from "@/lib/agency/storage";
import { formatUsd } from "@/lib/campaigns/catalog";
import {
  DELIVERIES_BUCKET,
  loadCampaign,
  loadSubmission,
  type SubmissionRow,
} from "@/lib/campaigns/data";
import { AGENT_LABELS, logEvent, notify } from "@/lib/campaigns/events";
import { CampaignActionError } from "@/lib/campaigns/hiring";

const MARKETPLACE_BUCKET = "assets";

export interface StorefrontDraft {
  id: string;
  creator_id: string;
  campaign_id: string;
  submission_id: string;
  status: "drafted" | "blocked" | "listed" | "dismissed" | "failed";
  reason: string | null;
  title: string | null;
  description: string | null;
  tags: string[];
  category: string | null;
  price_cents: number | null;
  license_slugs: string[];
  intake: CommerceIntakeResult | null;
  listed_asset_id: string | null;
  created_at: string;
  updated_at: string;
}

async function framesFor(submission: SubmissionRow): Promise<MediaPart[]> {
  if (submission.mime_type?.startsWith("image/")) {
    const original = await downloadBuffer(submission.storage_path, 200 * 1024 * 1024, DELIVERIES_BUCKET);
    return [{ mimeType: "image/jpeg", base64: (await imageForModel(original, 1024)).toString("base64") }];
  }
  const frames = await videoFrames(submission.storage_path, Number(submission.duration_seconds ?? 10), 4, 768, DELIVERIES_BUCKET);
  return frames.map((frame) => ({ mimeType: "image/jpeg", base64: frame.jpeg.toString("base64") }));
}

async function saveDraft(submission: SubmissionRow, fields: Partial<StorefrontDraft>): Promise<void> {
  const { error } = await supabaseAdmin.from("campaign_storefront_drafts").upsert(
    { creator_id: submission.creator_id, campaign_id: submission.campaign_id, submission_id: submission.id, ...fields },
    { onConflict: "submission_id" },
  );
  if (error) throw new Error(`Could not save the storefront draft: ${error.message}`);
}

export async function runStorefrontJob(job: LibraryJob): Promise<Record<string, unknown>> {
  const submission = await loadSubmission(String(job.payload.submission_id ?? ""));
  if (!submission) return { skipped: "submission gone" };
  const campaign = await loadCampaign(submission.campaign_id);
  if (!campaign) return { skipped: "campaign gone" };
  if (campaign.rights.exclusivity !== "none") return { skipped: "exclusive rights" };

  const { data: existing } = await supabaseAdmin
    .from("campaign_storefront_drafts")
    .select("status")
    .eq("submission_id", submission.id)
    .maybeSingle();
  if (existing && existing.status !== "failed") return { skipped: `already ${existing.status}` };

  if (submission.mime_type?.startsWith("audio/")) {
    await saveDraft(submission, {
      status: "blocked",
      reason: "Audio made for a brand usually names it, so the storefront agent doesn't list it.",
    });
    return { blocked: "audio" };
  }

  const connection = await loadModelConnection(submission.creator_id);
  const media = await framesFor(submission);
  if (media.length === 0) throw new Error("Couldn't read the file to check it.");

  const look = await generateText(
    {
      prompt: [
        "Look at these frames from a piece of content a creator made for a brand campaign.",
        "Does any frame show a brand: a logo, product packaging with a brand on it, a brand name on screen, or a clearly branded product?",
        'Reply with only this JSON: {"brand_visible": true|false, "what": "what you saw, or empty"}',
      ].join("\n"),
      media,
      feature: "campaign_storefront_check",
      tier: "fast",
      userId: submission.creator_id,
    },
    connection,
  );
  const verdict = extractJsonObject(look.text) as { brand_visible?: unknown; what?: unknown } | null;
  if (!verdict || verdict.brand_visible !== false) {
    const what = typeof verdict?.what === "string" && verdict.what.trim() ? verdict.what.trim().slice(0, 200) : "the brand";
    await saveDraft(submission, {
      status: "blocked",
      reason: `It shows ${what}. Work made for a brand can't be resold with their brand in it.`,
    });
    return { blocked: "brand visible" };
  }

  const prompt = buildCommerceIntakePrompt(
    {
      title: submission.file_name.replace(/\.[^.]+$/, ""),
      description: campaign.brief?.deliverables.find((piece) => piece.title)?.notes ?? undefined,
      file_type: submission.mime_type?.startsWith("image/") ? "image" : "video",
    },
    { listingMode: true },
  );
  const reply = await generateText(
    { prompt, media: media.slice(0, 2), feature: "campaign_storefront_listing", tier: "deep", userId: submission.creator_id },
    connection,
  );
  const intake = extractJsonObject(reply.text) as CommerceIntakeResult | null;
  if (!intake) throw new Error("The storefront agent didn't return a listing.");

  const priceCents = suggestedPriceCents(intake.suggested_price_band, Number(intake.suggested_price_cents));
  const title = (intake.listing_title || submission.file_name).slice(0, 120);
  await saveDraft(submission, {
    status: "drafted",
    reason: null,
    title,
    description: intake.listing_description || intake.content_description || "",
    tags: Array.from(new Set((intake.suggested_tags ?? []).map((tag) => String(tag).toLowerCase()))).slice(0, 15),
    category: intake.suggested_categories?.[0] ?? null,
    price_cents: priceCents,
    license_slugs: ["personal", "commercial"],
    intake,
  });
  await logEvent(campaign.id, {
    actor: "agent",
    actorLabel: AGENT_LABELS.storefront,
    kind: "storefront_drafted",
    message: `Drafted a storefront listing for “${title}” at ${formatUsd(priceCents)}. It's only listed if you publish it.`,
    visibleTo: "creator",
  });
  await notify({
    userId: submission.creator_id,
    campaignId: campaign.id,
    title: "Your storefront agent drafted a listing",
    body: `This campaign's rights are non-exclusive, so you can also sell “${title}” (no brand in it) on your storefront. Review and publish it if you'd like.`,
    link: `/creator/jobs/${campaign.id}`,
  });
  return { drafted: true, price_cents: priceCents };
}

export async function listStorefrontDrafts(creatorId: string, campaignId: string): Promise<StorefrontDraft[]> {
  const { data } = await supabaseAdmin
    .from("campaign_storefront_drafts")
    .select("*")
    .eq("creator_id", creatorId)
    .eq("campaign_id", campaignId)
    .order("created_at", { ascending: true });
  return (data ?? []) as StorefrontDraft[];
}

/** The creator publishes a drafted listing to their storefront. It goes through moderation like any upload. */
export async function publishStorefrontDraft(
  creatorId: string,
  draftId: string,
  edits: { title?: string; description?: string; price_cents?: number },
): Promise<{ assetId: string; published: boolean }> {
  const { data } = await supabaseAdmin
    .from("campaign_storefront_drafts")
    .select("*")
    .eq("id", draftId)
    .eq("creator_id", creatorId)
    .maybeSingle();
  const draft = data as StorefrontDraft | null;
  if (!draft) throw new CampaignActionError("Draft not found.", 404);
  if (draft.status !== "drafted") throw new CampaignActionError("This draft can't be published.");

  const campaign = await loadCampaign(draft.campaign_id);
  if (!campaign || campaign.rights.exclusivity !== "none") {
    throw new CampaignActionError("The brand's rights on this work are exclusive.");
  }
  const submission = await loadSubmission(draft.submission_id);
  if (!submission) throw new CampaignActionError("The file is gone.", 404);

  const title = (edits.title?.trim() || draft.title || "Untitled").slice(0, 120);
  const description = (edits.description?.trim() || draft.description || "").slice(0, 4000);
  const priceCents = Math.round(Number(edits.price_cents ?? draft.price_cents ?? 0));
  if (!(priceCents >= 100 && priceCents <= 1_000_000)) throw new CampaignActionError("Set a price between $1 and $10,000.");

  const contentType = submission.mime_type?.startsWith("image/") ? "image" : "video";
  const ext = submission.file_name.includes(".") ? submission.file_name.slice(submission.file_name.lastIndexOf(".") + 1).toLowerCase() : "bin";
  const stamp = Date.now();
  const storagePath = `${creatorId}/${stamp}.${ext}`;
  await copyObject(submission.storage_path, storagePath, DELIVERIES_BUCKET, MARKETPLACE_BUCKET);
  let thumbnailPath: string | null = null;
  if (contentType === "video" && submission.thumbnail_path) {
    // The campaign thumbnail is watermarked; the listing gets a clean frame from the original.
    const frames = await videoFrames(submission.storage_path, Number(submission.duration_seconds ?? 10), 1, 1280, DELIVERIES_BUCKET).catch(() => []);
    if (frames[0]) {
      thumbnailPath = `${creatorId}/thumbnails/${stamp}.jpg`;
      const { error } = await supabaseAdmin.storage
        .from(MARKETPLACE_BUCKET)
        .upload(thumbnailPath, frames[0].jpeg, { contentType: "image/jpeg", upsert: true });
      if (error) thumbnailPath = null;
    }
  }

  const { data: licenseTypes } = await supabaseAdmin
    .from("license_types")
    .select("id, slug")
    .eq("is_active", true)
    .in("slug", draft.license_slugs.length ? draft.license_slugs : ["personal", "commercial"]);
  if (!licenseTypes?.length) throw new Error("No active license types to list under.");

  const { data: listed, error: insertError } = await supabaseAdmin
    .from("assets")
    .insert({
      owner_id: creatorId,
      title,
      description,
      content_type: contentType,
      category: draft.category,
      subcategory: null,
      storage_path: storagePath,
      thumbnail_path: thumbnailPath,
      price_cents: priceCents,
      ai_model: null,
      tags: draft.tags.length ? draft.tags : null,
      is_public: false,
      moderation_status: "pending",
      origin_creator_id: creatorId,
      origin_license: "commercial",
      is_remix: false,
    })
    .select("id, owner_id, content_type, storage_path, thumbnail_path, title, description")
    .single();
  if (insertError || !listed) throw new Error(`Could not create the listing: ${insertError?.message}`);

  try {
    const write = async (table: string, rows: Record<string, unknown> | Record<string, unknown>[]) => {
      const { error } = await supabaseAdmin.from(table).insert(rows);
      if (error) throw new Error(`Could not write ${table}: ${error.message}`);
    };
    await write(
      "asset_licenses",
      licenseTypes.map((license) => ({ asset_id: listed.id, license_type_id: license.id, price_override: null, is_available: true })),
    );
    await write("asset_metadata", {
      asset_id: listed.id,
      file_size: submission.size_bytes,
      width: submission.width,
      height: submission.height,
      duration_seconds: submission.duration_seconds,
      word_count: null,
      language: null,
      programming_language: null,
    });
    await write("asset_commerce_profiles", {
      asset_id: listed.id,
      user_id: creatorId,
      source_path: "campaign_storefront",
      decision_id: null,
      content_description: draft.intake?.content_description ?? description,
      technical_quality_score: draft.intake?.technical_quality_score ?? null,
      market_fit_score: draft.intake?.market_fit_score ?? null,
      originality_proxy_score: draft.intake?.originality_proxy_score ?? null,
      policy_risk_score: draft.intake?.policy_risk_score ?? null,
      narrative_potential_score: null,
      repeatability_potential_score: null,
      commerce_readiness_score: draft.intake?.commerce_readiness_score ?? null,
      listing_readiness_status: "ready",
      suggested_categories: draft.intake?.suggested_categories ?? [],
      suggested_product_shapes: draft.intake?.suggested_product_shapes ?? ["single"],
      suggested_tags: draft.intake?.suggested_tags ?? [],
      suggested_keywords: draft.intake?.suggested_keywords ?? [],
      suggested_price_band: draft.intake?.suggested_price_band ?? null,
      suggested_license_type: draft.intake?.suggested_license_type ?? null,
      bundle_candidates: [],
      preview_strength: draft.intake?.preview_strength ?? null,
      thumbnail_notes: draft.intake?.thumbnail_notes ?? null,
      recommended_next_commerce_action: draft.intake?.recommended_next_commerce_action ?? null,
      profile_confidence: draft.intake?.profile_confidence ?? null,
      updated_at: new Date().toISOString(),
    });
  } catch (error) {
    await deleteAssetCascade(listed.id, creatorId).catch(() => undefined);
    throw error;
  }

  // The Commerce AI dashboard reads agent_decisions; the listing stands without it.
  const { error: decisionError } = await supabaseAdmin.from("agent_decisions").insert({
    asset_id: listed.id,
    agent_type: "campaign_storefront",
    input: { campaign_id: draft.campaign_id, submission_id: draft.submission_id },
    output: { action: "LIST", price_cents: priceCents, title, auto_applied: false },
    explanation: "Campaign work with non-exclusive rights and no brand in it; the creator published the storefront agent's draft.",
  });
  if (decisionError) console.error("[campaigns/storefront] agent decision not recorded", decisionError.message);

  await supabaseAdmin
    .from("campaign_storefront_drafts")
    .update({ status: "listed", listed_asset_id: listed.id, title, description, price_cents: priceCents })
    .eq("id", draft.id);
  const moderation = await moderateAndPublish(listed, creatorId);
  return { assetId: listed.id, published: moderation.safe };
}

export async function dismissStorefrontDraft(creatorId: string, draftId: string): Promise<void> {
  const { error } = await supabaseAdmin
    .from("campaign_storefront_drafts")
    .update({ status: "dismissed" })
    .eq("id", draftId)
    .eq("creator_id", creatorId)
    .in("status", ["drafted", "blocked", "failed"]);
  if (error) throw new Error(error.message);
}
