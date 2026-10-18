// Phase 4: auto-list.
//
// Library assets that pass the auto-list rules (80+ by default, clean rights,
// clean audit) are listed on the marketplace by the Commerce Intake Agent in
// listing mode: it writes the title, description, tags and an exact price.
// The new listing then goes through the same AI moderation as a hand-made
// upload — it is public only once moderation approves it.

import { supabaseAdmin } from "@/lib/supabaseServer";
import { buildCommerceIntakePrompt, type CommerceIntakeResult } from "@/lib/ai/commerceIntake";
import { generateText, loadModelConnection } from "@/lib/ai/modelGateway";
import { moderateAndPublish } from "@/lib/assetModeration";
import { deleteAssetCascade } from "@/lib/deleteAssetCascade";
import { loadAgencyAccount } from "@/lib/agency/access";
import { loadLibraryAsset, type LibraryAssetRow } from "@/lib/agency/analyze";
import { extractJsonObject } from "@/lib/agency/classification";
import { PermanentJobError, type LibraryJob } from "@/lib/agency/jobs";
import { decideAutoList, LISTABLE_MODALITIES, suggestedPriceCents } from "@/lib/agency/listingRules";
import { copyObject, LIBRARY_BUCKET } from "@/lib/agency/storage";

const MARKETPLACE_BUCKET = "assets";

/** KAIZORA sells three licenses; the intake agent suggests one of four looser labels. */
function licenseSlugsFor(suggested: string | null | undefined): string[] {
  switch ((suggested ?? "").toLowerCase()) {
    case "extended":
      return ["personal", "commercial", "royalty-free"];
    case "personal":
    case "cc":
      return ["personal"];
    default:
      return ["personal", "commercial"];
  }
}

async function existingCategories(): Promise<string[]> {
  const { data } = await supabaseAdmin
    .from("assets")
    .select("category")
    .eq("is_public", true)
    .not("category", "is", null)
    .limit(2000);
  return Array.from(
    new Set((data ?? []).map((row) => String(row.category ?? "").trim()).filter(Boolean)),
  );
}

async function writeListingCopy(asset: LibraryAssetRow): Promise<CommerceIntakeResult> {
  const prompt = buildCommerceIntakePrompt(
    {
      title: asset.title ?? undefined,
      description: asset.description ?? undefined,
      tags: [...asset.style_tags, ...asset.subject_tags],
      file_type: asset.modality,
      existing_categories: await existingCategories(),
    },
    { listingMode: true },
  );

  // Same routing as the rest of the library: the enterprise's own model when
  // it has connected one, Gemini Pro otherwise.
  const connection = await loadModelConnection(asset.owner_id);
  const reply = await generateText(
    { prompt, feature: "library_auto_list", tier: "deep", userId: asset.owner_id },
    connection,
  );
  const parsed = extractJsonObject(reply.text) as CommerceIntakeResult | null;
  if (!parsed || typeof parsed !== "object") {
    throw new Error("The Commerce Intake Agent did not return a listing.");
  }
  return parsed;
}

function extensionFrom(path: string): string {
  const match = path.match(/\.([a-z0-9]+)$/i);
  return match ? match[1].toLowerCase() : "bin";
}

async function insertOrThrow(table: string, rows: Record<string, unknown> | Record<string, unknown>[]) {
  const { error } = await supabaseAdmin.from(table).insert(rows);
  if (error) throw new Error(`Could not write ${table}: ${error.message}`);
}

/** Everything a listing needs besides the asset row itself. */
async function completeListing(
  listedId: string,
  asset: LibraryAssetRow,
  threshold: number,
  listing: {
    intake: CommerceIntakeResult;
    licenseTypeIds: string[];
    description: string;
    title: string;
    priceCents: number;
  },
): Promise<void> {
  const { intake, description, title, priceCents } = listing;

  if (listing.licenseTypeIds.length === 0) {
    throw new PermanentJobError("No active license types to offer the listing under.");
  }
  await insertOrThrow(
    "asset_licenses",
    listing.licenseTypeIds.map((licenseTypeId) => ({
      asset_id: listedId,
      license_type_id: licenseTypeId,
      price_override: null,
      is_available: true,
    })),
  );

  await insertOrThrow("asset_metadata", {
    asset_id: listedId,
    file_size: asset.size_bytes,
    width: asset.width,
    height: asset.height,
    duration_seconds: asset.duration_seconds,
    word_count: null,
    language: (asset.classification?.language as string | null) ?? null,
    programming_language: null,
  });

  await insertOrThrow("asset_commerce_profiles", {
    asset_id: listedId,
    user_id: asset.owner_id,
    source_path: "agency_auto_list",
    decision_id: null,
    content_description: intake.content_description ?? description,
    technical_quality_score: intake.technical_quality_score ?? null,
    market_fit_score: intake.market_fit_score ?? null,
    originality_proxy_score: intake.originality_proxy_score ?? null,
    policy_risk_score: intake.policy_risk_score ?? null,
    narrative_potential_score: null,
    repeatability_potential_score: null,
    commerce_readiness_score: asset.score,
    listing_readiness_status: "ready",
    suggested_categories: intake.suggested_categories ?? [],
    suggested_product_shapes: intake.suggested_product_shapes ?? ["single"],
    suggested_tags: intake.suggested_tags ?? [],
    suggested_keywords: intake.suggested_keywords ?? [],
    suggested_price_band: intake.suggested_price_band ?? null,
    suggested_license_type: intake.suggested_license_type ?? null,
    bundle_candidates: [],
    preview_strength: intake.preview_strength ?? null,
    thumbnail_notes: intake.thumbnail_notes ?? null,
    recommended_next_commerce_action: intake.recommended_next_commerce_action ?? null,
    profile_confidence: intake.profile_confidence ?? null,
    updated_at: new Date().toISOString(),
  });

  // The Commerce Intelligence dashboard reads agent_decisions.
  await insertOrThrow("agent_decisions", {
    asset_id: listedId,
    agent_type: "auto_list",
    input: {
      library_asset_id: asset.id,
      score: asset.score,
      threshold,
    },
    output: { action: "LIST", price_cents: priceCents, title, auto_applied: true },
    explanation: `Scored ${asset.score} (threshold ${threshold}) with no rights or audit flags; listed by the agency auto-list agent.`,
  });
}

/**
 * An asset that was unlisted still has its marketplace listing, just hidden.
 * Show that one again (re-moderating it if it never passed) rather than
 * creating a second listing. Returns null when the listing is gone.
 */
async function relist(asset: LibraryAssetRow): Promise<Record<string, unknown> | null> {
  const { data: listing } = await supabaseAdmin
    .from("assets")
    .select("id, owner_id, content_type, storage_path, thumbnail_path, title, description, moderation_status, price_cents")
    .eq("id", asset.listed_asset_id ?? "")
    .eq("owner_id", asset.owner_id)
    .maybeSingle();
  if (!listing) return null;

  const price = `$${(Number(listing.price_cents ?? 0) / 100).toFixed(2)}`;
  let published = listing.moderation_status === "approved";
  let note = `Live on the marketplace again at ${price}.`;
  if (published) {
    await supabaseAdmin.from("assets").update({ is_public: true }).eq("id", listing.id);
  } else {
    const moderation = await moderateAndPublish(listing, asset.owner_id);
    published = moderation.safe;
    if (!published) note = `Listed again at ${price} but held by moderation (${moderation.severity}).`;
  }

  await supabaseAdmin
    .from("library_assets")
    .update({ listing_status: "listed", listed_at: new Date().toISOString(), listing_note: note })
    .eq("id", asset.id);
  return { relisted: true, listed_asset_id: listing.id, published };
}

export async function runAutoList(job: LibraryJob): Promise<Record<string, unknown>> {
  if (!job.library_asset_id) throw new PermanentJobError("Auto-list job has no asset.");
  const [asset, account] = await Promise.all([
    loadLibraryAsset(job.library_asset_id),
    loadAgencyAccount(job.owner_id),
  ]);
  if (!asset || !account) return { skipped: "asset or account gone" };

  // A manual "list now" (from the library or over MCP) skips the toggle and
  // the threshold, but never Private Vault or the rights, audit and
  // duplicate blocks.
  const manual = job.payload.manual === true;
  const settings = manual
    ? { auto_list_enabled: true, auto_list_threshold: 0, vault_mode: account.vault_mode, manual: true }
    : account;

  // Re-check: the asset or the settings may have changed since it was queued.
  const decision = decideAutoList(asset, settings);
  if (decision.action !== "list") {
    if (decision.action === "block") {
      await supabaseAdmin
        .from("library_assets")
        .update({ listing_status: "blocked", listing_note: decision.reason })
        .eq("id", asset.id);
    }
    return { skipped: decision.reason };
  }

  if (asset.listed_asset_id) {
    const relisted = await relist(asset);
    if (relisted) return relisted;
  }

  const intake = await writeListingCopy(asset);
  const contentType = LISTABLE_MODALITIES[asset.modality]!;
  const priceCents = suggestedPriceCents(intake.suggested_price_band, Number(intake.suggested_price_cents));
  const title = (intake.listing_title || asset.title || asset.file_name).slice(0, 120);
  const description = intake.listing_description || intake.content_description || asset.description || "";
  const tags = Array.from(
    new Set(
      [...(intake.suggested_tags ?? []), ...asset.style_tags, ...asset.subject_tags].map((tag) =>
        String(tag).toLowerCase(),
      ),
    ),
  ).slice(0, 15);
  const category = intake.suggested_categories?.[0] ?? null;

  // The marketplace serves from its own bucket, under the owner's folder like
  // a creator upload.
  const stamp = Date.now();
  const storagePath = `${asset.owner_id}/${stamp}.${extensionFrom(asset.storage_path)}`;
  await copyObject(asset.storage_path, storagePath, asset.storage_bucket || LIBRARY_BUCKET, MARKETPLACE_BUCKET);

  let thumbnailPath: string | null = null;
  if (asset.thumbnail_path && (contentType === "video" || contentType === "audio")) {
    const candidate = `${asset.owner_id}/thumbnails/${stamp}.jpg`;
    thumbnailPath = await copyObject(asset.thumbnail_path, candidate, LIBRARY_BUCKET, MARKETPLACE_BUCKET)
      .then(() => candidate)
      .catch(() => null);
  }

  const slugs = licenseSlugsFor(intake.suggested_license_type);
  const { data: licenseTypes } = await supabaseAdmin
    .from("license_types")
    .select("id, slug")
    .eq("is_active", true)
    .in("slug", slugs);

  const { data: listed, error: insertError } = await supabaseAdmin
    .from("assets")
    .insert({
      owner_id: asset.owner_id,
      title,
      description,
      content_type: contentType,
      category,
      subcategory: null,
      storage_path: storagePath,
      thumbnail_path: thumbnailPath,
      price_cents: priceCents,
      ai_model: null,
      tags: tags.length > 0 ? tags : null,
      is_public: false,
      moderation_status: "pending",
      origin_creator_id: asset.owner_id,
      origin_license: slugs.includes("commercial") ? "commercial" : null,
      is_remix: false,
    })
    .select("id, owner_id, content_type, storage_path, thumbnail_path, title, description")
    .single();
  if (insertError || !listed) {
    throw new Error(`Could not create the marketplace listing: ${insertError?.message}`);
  }

  try {
    await completeListing(listed.id, asset, account.auto_list_threshold, {
      intake,
      licenseTypeIds: (licenseTypes ?? []).map((license) => license.id),
      description,
      title,
      priceCents,
    });
  } catch (error) {
    // Half a listing (no licenses, say) can't be bought. Remove it so the
    // retry starts clean instead of listing the asset twice.
    await deleteAssetCascade(listed.id, asset.owner_id).catch((cleanupError) =>
      console.error("[agency/auto-list] rollback failed", { listing: listed.id, cleanupError }),
    );
    throw error;
  }

  await supabaseAdmin
    .from("library_assets")
    .update({
      listing_status: "listed",
      listed_asset_id: listed.id,
      listed_at: new Date().toISOString(),
      listing_note: `Listed at $${(priceCents / 100).toFixed(2)}; awaiting moderation.`,
    })
    .eq("id", asset.id);

  // Moderation runs last and is not rolled back: if it fails, the listing
  // simply stays hidden as "pending" for an admin, like any upload.
  const moderation = await moderateAndPublish(listed, asset.owner_id);
  await supabaseAdmin
    .from("library_assets")
    .update({
      listing_note: moderation.safe
        ? `Live on the marketplace at $${(priceCents / 100).toFixed(2)}.`
        : `Listed at $${(priceCents / 100).toFixed(2)} but held by moderation (${moderation.severity}).`,
    })
    .eq("id", asset.id);

  return { listed_asset_id: listed.id, price_cents: priceCents, published: moderation.safe };
}
