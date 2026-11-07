// Phase 2: organize, tag, score, classify.
//
// Every library asset goes through one `analyze` job:
//   1. probe it (dimensions, codecs, duration, perceptual hash)
//   2. make a preview thumbnail
//   3. classify it — content type, style and subject tags, usage-rights flags
//      (Gemini Flash by default, or the enterprise's own model)
//   4. score it with the existing Decision Layer engine (or, for an
//      enterprise on its own model, the same six axes through that model)
//   5. hand it to the auto-list rules

import Replicate from "replicate";
import { supabaseAdmin } from "@/lib/supabaseServer";
import {
  analyzeImage,
  type CreatorContext,
} from "@/app/api/decision-layer/analyze/image-analysis";
import { analyzeVideo } from "@/app/api/decision-layer/analyze/video-analysis";
import { analyzeAudio } from "@/app/api/decision-layer/analyze/audio-analysis";
import { analyzeText } from "@/app/api/decision-layer/analyze/text-analysis";
import {
  describeRoute,
  generateText,
  loadModelConnection,
  type MediaPart,
  type ModelConnection,
} from "@/lib/ai/modelGateway";
import { loadAgencyAccount } from "@/lib/agency/access";
import {
  buildClassificationPrompt,
  extractJsonObject,
  groundedName,
  normalizeClassification,
  type LibraryClassification,
} from "@/lib/agency/classification";
import { formatTags } from "@/lib/agency/deliveryFormat";
import { enqueueJobs, JOB_PRIORITY, PermanentJobError, type LibraryJob } from "@/lib/agency/jobs";
import { decideAutoList } from "@/lib/agency/listingRules";
import type { LibraryModality } from "@/lib/agency/media";
import {
  audioClip,
  imageForModel,
  probeLibraryFile,
  thumbnailFromImage,
  videoFrames,
  videoThumbnail,
  type MediaProbe,
} from "@/lib/agency/probe";
import { buildScoringPrompt, normalizeScore } from "@/lib/agency/scoring";
import {
  downloadBuffer,
  signedUrl,
  uploadBuffer,
  WORKER_URL_TTL_SECONDS,
} from "@/lib/agency/storage";

export const LIBRARY_ASSET_COLUMNS =
  "id, owner_id, import_id, storage_bucket, storage_path, original_storage_path, thumbnail_path, source, source_ref, source_path, file_name, file_ext, mime_type, size_bytes, sha256, modality, width, height, duration_seconds, media_info, perceptual_hash, status, status_detail, title, description, content_type, style_tags, subject_tags, folder_tags, usage_rights_flags, classification, classified_at, classified_by_model, score, score_verdict, score_details, scored_at, scored_by_model, health, audit_issues, last_audited_at, audit_acknowledged_at, duplicate_of, listing_status, listing_note, listed_asset_id, listed_at, is_private, client_name, campaign_name, format_tags, created_at, updated_at";

export interface LibraryAssetRow {
  id: string;
  owner_id: string;
  import_id: string | null;
  storage_bucket: string;
  storage_path: string;
  original_storage_path: string | null;
  thumbnail_path: string | null;
  source: string;
  source_ref: string | null;
  source_path: string;
  file_name: string;
  file_ext: string | null;
  mime_type: string | null;
  size_bytes: number;
  sha256: string;
  modality: LibraryModality;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  media_info: Record<string, unknown>;
  perceptual_hash: string | null;
  status: string;
  status_detail: string | null;
  title: string | null;
  description: string | null;
  content_type: string | null;
  style_tags: string[];
  subject_tags: string[];
  folder_tags: string[];
  usage_rights_flags: string[];
  classification: Record<string, unknown> | null;
  classified_at: string | null;
  classified_by_model: string | null;
  score: number | null;
  score_verdict: string | null;
  score_details: Record<string, unknown> | null;
  scored_at: string | null;
  scored_by_model: string | null;
  health: string;
  audit_issues: unknown[];
  last_audited_at: string | null;
  audit_acknowledged_at: string | null;
  duplicate_of: string | null;
  listing_status: string;
  listing_note: string | null;
  listed_asset_id: string | null;
  listed_at: string | null;
  is_private: boolean;
  client_name: string | null;
  campaign_name: string | null;
  format_tags: string[];
  created_at: string;
  updated_at: string;
}

export async function loadLibraryAsset(id: string): Promise<LibraryAssetRow | null> {
  const { data } = await supabaseAdmin
    .from("library_assets")
    .select(LIBRARY_ASSET_COLUMNS)
    .eq("id", id)
    .maybeSingle();
  return (data as LibraryAssetRow | null) ?? null;
}

export function thumbnailPathFor(asset: { owner_id: string; id: string }): string {
  return `${asset.owner_id}/thumbnails/${asset.id}.jpg`;
}

/** What the scoring engine is told about the "creator" — an agency selling to brands. */
const AGENCY_CONTEXT: CreatorContext = {
  goal: "License or sell this asset to brands and agencies on the KAIZORA marketplace",
  buyer: "brands, agencies and marketing teams",
  qualityLevel: "professional",
};

const CLASSIFY_FRAMES = 6;
const SCORE_FRAMES = 16;
const MAX_TEXT_EXCERPT_BYTES = 200 * 1024;
const MAX_INLINE_PDF_BYTES = 15 * 1024 * 1024;
const MAX_AUDIO_SCORE_BYTES = 100 * 1024 * 1024;

function factsForPrompt(asset: LibraryAssetRow, probe: MediaProbe): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries({
      width: probe.width ?? asset.width,
      height: probe.height ?? asset.height,
      duration_seconds: probe.durationSeconds ?? asset.duration_seconds,
      size_bytes: asset.size_bytes,
      ...probe.mediaInfo,
    }).filter(([, value]) => value != null && String(value) !== ""),
  );
}

/** The media a model sees for classification. */
async function classificationMedia(
  asset: LibraryAssetRow,
  probe: MediaProbe & { imageBuffer: Buffer | null },
): Promise<{ media: MediaPart[]; textExcerpt: string | null }> {
  const media: MediaPart[] = [];
  let textExcerpt: string | null = null;

  if (asset.modality === "image" && probe.imageBuffer) {
    const jpeg = await imageForModel(probe.imageBuffer).catch(() => null);
    if (jpeg) media.push({ mimeType: "image/jpeg", base64: jpeg.toString("base64") });
  }

  if (asset.modality === "video" && probe.durationSeconds) {
    const frames = await videoFrames(asset.storage_path, probe.durationSeconds, CLASSIFY_FRAMES);
    for (const frame of frames) media.push({ mimeType: "image/jpeg", base64: frame.jpeg.toString("base64") });
    // Sound is where unlicensed music hides.
    if (probe.facts.hasAudioStream) {
      const clip = await audioClip(asset.storage_path).catch(() => null);
      if (clip) media.push({ mimeType: "audio/mp3", base64: clip.toString("base64") });
    }
  }

  if (asset.modality === "audio") {
    const clip = await audioClip(asset.storage_path).catch(() => null);
    if (clip) media.push({ mimeType: "audio/mp3", base64: clip.toString("base64") });
  }

  if (asset.modality === "text") {
    const buffer = await downloadBuffer(asset.storage_path, MAX_TEXT_EXCERPT_BYTES).catch(() => null);
    textExcerpt = buffer ? buffer.toString("utf8").slice(0, 20_000) : null;
  }

  if (asset.modality === "document" && asset.file_ext === "pdf" && asset.size_bytes <= MAX_INLINE_PDF_BYTES) {
    const pdf = await downloadBuffer(asset.storage_path, MAX_INLINE_PDF_BYTES).catch(() => null);
    if (pdf) media.push({ mimeType: "application/pdf", base64: pdf.toString("base64") });
  }

  return { media, textExcerpt };
}

async function classify(
  asset: LibraryAssetRow,
  probe: MediaProbe & { imageBuffer: Buffer | null },
  connection: ModelConnection | null,
): Promise<LibraryClassification> {
  const { media, textExcerpt } = await classificationMedia(asset, probe);
  const prompt = buildClassificationPrompt({
    fileName: asset.file_name,
    folderPath: asset.source_path,
    modality: asset.modality,
    facts: factsForPrompt(asset, probe),
    textExcerpt,
  });

  const result = await generateText(
    { prompt, media, feature: "library_classify", tier: "fast", userId: asset.owner_id },
    connection,
  );
  const classification = normalizeClassification(
    extractJsonObject(result.text),
    asset.title || asset.file_name,
  );
  if (!classification) throw new Error("The classifier did not return a usable JSON object.");
  return classification;
}

interface ScoreOutcome {
  score: number;
  verdict: string;
  details: Record<string, unknown>;
  model: string;
}

/** Fields of a Decision Layer result worth keeping next to the score. */
function decisionLayerDetails(result: {
  readinessScores?: unknown;
  alignmentVerdict?: string;
  topPainPoint?: string;
  pricingTiers?: unknown;
  myRecommendation?: unknown;
  exactEdits?: unknown;
}): Record<string, unknown> {
  return {
    engine: "decision_layer",
    axes: result.readinessScores ?? [],
    verdict: result.alignmentVerdict ?? null,
    top_pain_point: result.topPainPoint ?? null,
    pricing_tiers: result.pricingTiers ?? [],
    recommendation: result.myRecommendation ?? null,
    exact_edits: Array.isArray(result.exactEdits) ? result.exactEdits.slice(0, 5) : [],
  };
}

/** The existing Decision Layer scoring engine, fed straight from storage. */
async function scoreWithDecisionLayer(
  asset: LibraryAssetRow,
  probe: MediaProbe & { imageBuffer: Buffer | null },
): Promise<ScoreOutcome | null> {
  const name = asset.file_name;

  if (asset.modality === "image" && probe.imageBuffer) {
    const jpeg = await imageForModel(probe.imageBuffer, 2048);
    const file = new File([new Uint8Array(jpeg)], name.replace(/\.[^.]+$/, ".jpg"), { type: "image/jpeg" });
    const result = await analyzeImage(file, null, "", AGENCY_CONTEXT, null, "fast");
    return {
      score: Math.round(result.overallReadiness),
      verdict: result.alignmentVerdict,
      details: decisionLayerDetails(result),
      model: "decision_layer:image",
    };
  }

  if (asset.modality === "video" && probe.durationSeconds) {
    const frames = await videoFrames(asset.storage_path, probe.durationSeconds, SCORE_FRAMES);
    if (frames.length === 0) return null;
    const clip = probe.facts.hasAudioStream ? await audioClip(asset.storage_path).catch(() => null) : null;
    const result = await analyzeVideo(
      frames.map((frame) => ({
        base64: `data:image/jpeg;base64,${frame.jpeg.toString("base64")}`,
        timestamp: frame.seconds,
      })),
      probe.durationSeconds,
      null,
      "",
      AGENCY_CONTEXT,
      null,
      { audioBase64: clip ? clip.toString("base64") : null, hasAudio: Boolean(clip) },
      new Replicate({ auth: process.env.REPLICATE_API_TOKEN }),
    );
    return {
      score: Math.round(result.overallReadiness),
      verdict: result.alignmentVerdict,
      details: decisionLayerDetails(result),
      model: "decision_layer:video",
    };
  }

  if (asset.modality === "audio" && asset.size_bytes <= MAX_AUDIO_SCORE_BYTES) {
    const buffer = await downloadBuffer(asset.storage_path, MAX_AUDIO_SCORE_BYTES);
    const file = new File([new Uint8Array(buffer)], name, { type: asset.mime_type || "audio/mpeg" });
    const url = await signedUrl(asset.storage_path, WORKER_URL_TTL_SECONDS);
    const result = await analyzeAudio(
      file,
      url,
      new Replicate({ auth: process.env.REPLICATE_API_TOKEN }),
      AGENCY_CONTEXT,
      probe.durationSeconds ?? 0,
    );
    return {
      score: Math.round(result.overallReadiness),
      verdict: result.alignmentVerdict,
      details: decisionLayerDetails(result),
      model: "decision_layer:audio",
    };
  }

  const isPdf = asset.modality === "document" && asset.file_ext === "pdf";
  if (asset.modality === "text" || (isPdf && asset.size_bytes <= MAX_INLINE_PDF_BYTES)) {
    const limit = isPdf ? MAX_INLINE_PDF_BYTES : MAX_TEXT_EXCERPT_BYTES;
    const buffer = await downloadBuffer(asset.storage_path, limit).catch(() => null);
    if (!buffer) return null;
    const file = new File([new Uint8Array(buffer)], name, {
      type: isPdf ? "application/pdf" : asset.mime_type || "text/plain",
    });
    const result = await analyzeText(file, null, "", AGENCY_CONTEXT, null);
    return {
      score: Math.round(result.overallReadiness),
      verdict: result.alignmentVerdict,
      details: decisionLayerDetails(result),
      model: "decision_layer:text",
    };
  }

  return null;
}

/**
 * Scoring in one model call, through the gateway: the enterprise's own model
 * when it has connected one, otherwise Gemini. Same axes, same verdicts as
 * the Decision Layer. Private Vault uses it for audio and video too, because
 * the full analyzers for those also send the soundtrack to Replicate.
 */
async function scoreThroughGateway(
  asset: LibraryAssetRow,
  probe: MediaProbe & { imageBuffer: Buffer | null },
  classification: LibraryClassification,
  connection: ModelConnection | null,
): Promise<ScoreOutcome | null> {
  if (asset.modality === "other") return null;
  const { media } = await classificationMedia(asset, probe);
  const result = await generateText(
    {
      prompt: buildScoringPrompt({
        fileName: asset.file_name,
        modality: asset.modality,
        title: classification.title,
        description: classification.description,
        facts: factsForPrompt(asset, probe),
      }),
      media,
      feature: "library_score",
      tier: "deep",
      userId: asset.owner_id,
    },
    connection,
  );
  const score = normalizeScore(extractJsonObject(result.text));
  if (!score) throw new Error("The scoring model did not return usable axis scores.");
  return {
    score: score.score,
    verdict: score.verdict,
    details: {
      engine: connection ? "own_model" : "single_provider",
      axes: score.axes,
      verdict: score.verdict,
      top_pain_point: score.topPainPoint,
      recommendation: score.recommendation,
    },
    model: await describeRoute(connection, "deep"),
  };
}

/**
 * The spelling a name already has in this library ("ACME" → "Acme"), so one
 * client doesn't split into two in the filters.
 */
async function existingSpelling(
  ownerId: string,
  column: "client_name" | "campaign_name",
  name: string | null,
): Promise<string | null> {
  if (!name) return null;
  const { data } = await supabaseAdmin
    .from("library_assets")
    .select(column)
    .eq("owner_id", ownerId)
    .ilike(column, name.replace(/[%_\\]/g, (char) => `\\${char}`))
    .limit(1)
    .maybeSingle();
  const existing = (data as Record<string, string | null> | null)?.[column];
  return existing ?? name;
}

/**
 * Logs each step's start and finish with its duration, so the server logs
 * show where a file is — and, if one hangs, which step never finished.
 */
function stepLogger(job: LibraryJob, asset: LibraryAssetRow) {
  const label = `[agency/analyze] job ${job.id} · ${asset.file_name} (${asset.modality})`;
  return async function step<T>(name: string, work: () => Promise<T>): Promise<T> {
    const started = Date.now();
    const elapsed = () => `${((Date.now() - started) / 1000).toFixed(1)}s`;
    console.log(`${label} · ${name}…`);
    try {
      const result = await work();
      console.log(`${label} · ${name} done in ${elapsed()}`);
      return result;
    } catch (error) {
      console.error(`${label} · ${name} failed after ${elapsed()}: ${(error as Error)?.message ?? error}`);
      throw error;
    }
  };
}

export async function runAnalyze(job: LibraryJob): Promise<Record<string, unknown>> {
  if (!job.library_asset_id) throw new PermanentJobError("Analyze job has no asset.");
  const asset = await loadLibraryAsset(job.library_asset_id);
  if (!asset) return { skipped: "asset deleted" };
  const step = stepLogger(job, asset);

  await supabaseAdmin
    .from("library_assets")
    .update({ status: "processing", status_detail: null })
    .eq("id", asset.id);

  const probe = await step("read file", () => probeLibraryFile(asset));
  if (!probe.facts.fetched) {
    throw new PermanentJobError(probe.facts.error || "The stored file could not be read.");
  }

  // Preview first: the library grid needs it even if the models fail.
  let thumbnailPath = asset.thumbnail_path;
  if (!thumbnailPath && probe.facts.parsed) {
    await step("thumbnail", async () => {
      const thumbnail =
        asset.modality === "image" && probe.imageBuffer
          ? await thumbnailFromImage(probe.imageBuffer).catch(() => null)
          : asset.modality === "video"
            ? await videoThumbnail(asset.storage_path, probe.durationSeconds).catch(() => null)
            : null;
      if (thumbnail) {
        thumbnailPath = thumbnailPathFor(asset);
        await uploadBuffer(thumbnailPath, thumbnail, "image/jpeg");
      }
    });
  }

  await supabaseAdmin
    .from("library_assets")
    .update({
      width: probe.width ?? asset.width,
      height: probe.height ?? asset.height,
      duration_seconds: probe.durationSeconds ?? asset.duration_seconds,
      media_info: { ...asset.media_info, ...probe.mediaInfo },
      perceptual_hash: probe.perceptualHash ?? asset.perceptual_hash,
      thumbnail_path: thumbnailPath,
      format_tags: formatTags({
        modality: asset.modality,
        width: probe.width ?? asset.width,
        height: probe.height ?? asset.height,
      }),
    })
    .eq("id", asset.id);

  const [connection, account] = await Promise.all([
    loadModelConnection(asset.owner_id),
    loadAgencyAccount(asset.owner_id),
  ]);
  const classification = await step(`classify (${await describeRoute(connection, "fast")})`, () =>
    classify(asset, probe, connection),
  );
  // Private Vault keeps every file with one AI provider.
  const singleProvider =
    Boolean(account?.vault_mode) && (asset.modality === "audio" || asset.modality === "video");

  // A broken file still gets classified (so it can be found), but scoring it
  // would only score the damage. The audit agent flags it instead.
  const scorable = probe.facts.parsed && probe.facts.tailDecodes !== false;
  const scored = scorable
    ? connection || singleProvider
      ? await step(`score (${await describeRoute(connection, "deep")})`, () =>
          scoreThroughGateway(asset, probe, classification, connection),
        )
      : await step("score (Decision Layer)", () => scoreWithDecisionLayer(asset, probe))
    : null;

  // Client and campaign: what the import or a person set wins; otherwise
  // what the tagging agent read from the folder and file names.
  const [clientName, campaignName] = await Promise.all([
    asset.client_name ??
      existingSpelling(asset.owner_id, "client_name", groundedName(classification.client, asset.source_path, asset.file_name)),
    asset.campaign_name ??
      existingSpelling(asset.owner_id, "campaign_name", groundedName(classification.campaign, asset.source_path, asset.file_name)),
  ]);

  const now = new Date().toISOString();
  if (!scorable) {
    console.log(
      `[agency/analyze] job ${job.id} · ${asset.file_name} · not scored: the file looks damaged` +
        (probe.facts.error ? ` (${probe.facts.error})` : ""),
    );
  }
  const { data: updated, error } = await supabaseAdmin
    .from("library_assets")
    .update({
      status: "ready",
      status_detail: scorable ? null : "Classified, but not scored: the file looks damaged.",
      title: classification.title,
      description: classification.description,
      content_type: classification.contentType,
      style_tags: classification.styleTags,
      subject_tags: classification.subjectTags,
      usage_rights_flags: classification.usageRightsFlags,
      classification: {
        language: classification.language,
        quality_notes: classification.qualityNotes,
        confidence: classification.confidence,
      },
      classified_at: now,
      classified_by_model: await describeRoute(connection, "fast"),
      client_name: clientName,
      campaign_name: campaignName,
      ...(scored
        ? {
            score: scored.score,
            score_verdict: scored.verdict,
            score_details: scored.details,
            scored_at: now,
            scored_by_model: scored.model,
          }
        : {}),
    })
    .eq("id", asset.id)
    .select(LIBRARY_ASSET_COLUMNS)
    .single();
  if (error) throw new Error(`Could not save analysis: ${error.message}`);

  const saved = updated as LibraryAssetRow;
  if (!saved.last_audited_at) {
    // First pass: audit it now instead of waiting for the sweep. The audit
    // repairs what it can and then hands the asset to auto-list.
    await enqueueJobs([
      {
        owner_id: saved.owner_id,
        kind: "audit",
        library_asset_id: saved.id,
        priority: JOB_PRIORITY.analyze + 5,
      },
    ]);
  } else {
    await routeToAutoList(saved);
  }

  return {
    score: scored?.score ?? null,
    content_type: classification.contentType,
    rights_flags: classification.usageRightsFlags,
  };
}

/** Phase 4 hand-off: queue the listing, or record why it is blocked. */
export async function routeToAutoList(asset: LibraryAssetRow): Promise<void> {
  const account = await loadAgencyAccount(asset.owner_id);
  if (!account) return;

  const decision = decideAutoList(asset, account);
  if (decision.action === "list") {
    await enqueueJobs([{ owner_id: asset.owner_id, kind: "auto_list", library_asset_id: asset.id }]);
  } else if (decision.action === "block" && account.auto_list_enabled) {
    await supabaseAdmin
      .from("library_assets")
      .update({ listing_status: "blocked", listing_note: decision.reason })
      .eq("id", asset.id)
      .neq("listing_status", "listed");
  }
}
