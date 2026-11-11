import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { requireRemixUser } from "@/lib/remix/auth";
import { DECISION_LAYER_SOURCE_ID, lookupRemixRights } from "@/lib/remix/rights";
import {
  checkRemixOutput,
  remixLineageFor,
  remixOutputKind,
} from "@/lib/remix/sourceAccess";
import { FetchLimitError, fetchWithLimit } from "@/lib/remix/safeFetch";
import { ensureCommercialLicense } from "@/lib/remix/assetSave";
import { storedMediaType } from "@/lib/remix/mediaTypes";

// Matches the app's upload ceiling (next.config proxyClientMaxBodySize).
const MAX_OUTPUT_BYTES = 200 * 1024 * 1024;

// Only these generation details are stored on the asset. The output itself is
// stored as a file, never as a URL or base64 blob inside remix_data.
const REMIX_DATA_KEYS = [
  "mode",
  "aiMode",
  "modeLabel",
  "modelLabel",
  "prompt",
  "aspectRatio",
  "duration",
  "lockCharacter",
  "quality",
  "price",
  // Transform studio settings (shown on the asset page).
  "rotation",
  "flipH",
  "flipV",
  "scale",
] as const;

class SaveError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function pickRemixData(raw: unknown): Record<string, unknown> {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const picked: Record<string, unknown> = {};
  for (const key of REMIX_DATA_KEYS) {
    const value = source[key];
    if (value === undefined || value === null) continue;
    if (typeof value === "string") picked[key] = value.slice(0, 2000);
    else if (typeof value === "number" || typeof value === "boolean") picked[key] = value;
  }
  return picked;
}

async function loadOutput(outputUrl: string): Promise<{ buffer: Buffer; mime: string | null }> {
  if (outputUrl.startsWith("data:")) {
    const comma = outputUrl.indexOf(",");
    const mime = outputUrl.slice(5, outputUrl.indexOf(";")).toLowerCase();
    const buffer = Buffer.from(outputUrl.slice(comma + 1), "base64");
    if (buffer.length > MAX_OUTPUT_BYTES) throw new SaveError(413, "Output is too large to save.");
    return { buffer, mime };
  }

  try {
    return await fetchWithLimit(outputUrl, MAX_OUTPUT_BYTES);
  } catch (error) {
    if (error instanceof FetchLimitError && error.failure === "too_large") {
      throw new SaveError(413, "Output is too large to save.");
    }
    throw new SaveError(
      502,
      "Could not download the generated output. Generate the remix again and retry.",
    );
  }
}

/**
 * POST /api/remix/save — saves a generated remix to the caller's library.
 *
 * Runs server-side so remix rights, lineage and the Commercial license lock
 * cannot be skipped or forged by the browser.
 */
export async function POST(req: NextRequest) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  const userId = auth.userId;

  let uploadedPath: string | null = null;
  let insertedAssetId: string | null = null;

  try {
    const body = await req.json().catch(() => null);
    const sourceAssetId = body?.sourceAssetId;
    const outputUrl = body?.outputUrl;

    if (typeof sourceAssetId !== "string" || !sourceAssetId) {
      throw new SaveError(400, "Missing sourceAssetId.");
    }
    if (typeof outputUrl !== "string" || !outputUrl) {
      throw new SaveError(400, "Missing generated output. Generate the remix again and retry.");
    }

    const isDecisionLayer = sourceAssetId === DECISION_LAYER_SOURCE_ID;
    const lookup = isDecisionLayer ? null : await lookupRemixRights(userId, sourceAssetId);

    if (lookup && !lookup.found) {
      throw new SaveError(
        lookup.error ? 500 : 404,
        lookup.error ? "Could not verify remix rights." : "Source asset not found.",
      );
    }
    if (lookup?.found && !lookup.rights.canRemix) {
      throw new SaveError(
        403,
        "Your license does not include remix rights for this asset. A Commercial or Royalty-Free license is required.",
      );
    }
    const source = lookup?.found ? lookup : null;

    const outputCheck = checkRemixOutput({
      outputUrl,
      userId,
      supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL || "",
    });
    if (!outputCheck.ok) throw new SaveError(400, outputCheck.reason);

    const remixData = pickRemixData(body?.remixData);
    const kind = remixOutputKind(
      outputUrl,
      source?.asset.content_type ?? body?.sourceContentType ?? null,
      typeof remixData.aiMode === "string" ? remixData.aiMode : null,
    );

    const { buffer, mime: downloadedMime } = await loadOutput(outputUrl);
    if (buffer.length === 0) throw new SaveError(502, "The generated output is empty.");

    // A provider may label files generically; only reject a clear mismatch.
    const mimeMatchesKind = downloadedMime?.startsWith(`${kind}/`);
    if (downloadedMime && !mimeMatchesKind && downloadedMime !== "application/octet-stream") {
      throw new SaveError(422, `Expected a ${kind} output but received ${downloadedMime}.`);
    }
    const { mime, ext } = storedMediaType(kind, mimeMatchesKind ? downloadedMime : null);

    const path = `remixed/${userId}/${Date.now()}_${sourceAssetId}.${ext}`;
    const { error: uploadError } = await supabaseAdmin.storage
      .from("assets")
      .upload(path, buffer, { contentType: mime });
    if (uploadError) throw new Error(`Upload failed: ${uploadError.message}`);
    uploadedPath = path;

    const lineage = remixLineageFor({
      userId,
      source: source
        ? {
            ownerId: source.asset.owner_id,
            originCreatorId: source.asset.origin_creator_id,
            originLicense: source.asset.origin_license,
          }
        : null,
      isOwner: source?.rights.isOwner ?? false,
      heldLicense: source?.rights.heldLicense ?? null,
    });

    const decisionLayerTitle =
      typeof body?.title === "string" && body.title.trim()
        ? body.title.trim().slice(0, 200)
        : "Decision Layer Content";
    const baseTitle = source ? source.asset.title || "Untitled" : decisionLayerTitle;

    const { data: inserted, error: insertError } = await supabaseAdmin
      .from("assets")
      .insert({
        owner_id: userId,
        title: `${baseTitle} (Remixed)`,
        description: `Remixed with ${remixData.modeLabel || "AI"} — ${remixData.modelLabel || ""}`,
        content_type: kind,
        storage_path: path,
        thumbnail_path: kind === "image" ? path : null,
        is_public: false,
        is_remix: true,
        remix_type: remixData.mode === "transform" ? "transform" : "ai_regenerate",
        remix_data: source
          ? { originalAssetId: source.asset.id, ...remixData }
          : remixData,
        origin_creator_id: lineage.originCreatorId,
        origin_license: lineage.originLicense,
      })
      .select("id")
      .single();
    if (insertError || !inserted?.id) {
      throw new Error(`Asset insert failed: ${insertError?.message || "no id returned"}`);
    }
    insertedAssetId = inserted.id;

    if (lineage.originLicense === "commercial") {
      await ensureCommercialLicense(inserted.id);
    }

    if (source) {
      const { error: relationError } = await supabaseAdmin.from("remix_relations").insert({
        original_asset_id: source.asset.id,
        derived_asset_id: inserted.id,
      });
      if (relationError) throw new Error(`Remix relation failed: ${relationError.message}`);
    }

    return NextResponse.json({ success: true, assetId: inserted.id });
  } catch (error) {
    // Undo partial work so a failed save leaves no orphan file or asset.
    if (insertedAssetId) {
      await supabaseAdmin.from("asset_licenses").delete().eq("asset_id", insertedAssetId);
      await supabaseAdmin.from("assets").delete().eq("id", insertedAssetId);
    }
    if (uploadedPath) {
      await supabaseAdmin.storage.from("assets").remove([uploadedPath]);
    }

    if (error instanceof SaveError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    console.error("[remix/save] failed", {
      userId,
      message: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json(
      { success: false, error: "Failed to save the remix. Please try again." },
      { status: 500 },
    );
  }
}
