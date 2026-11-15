import { fal } from "@fal-ai/client";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { getActionCost, refundCreditReservation, reserveCredits, settleCreditReservation } from "@/lib/credits";
import { logFalUsage } from "@/lib/ai/genUsage";
import { ProjectError, assertUuid } from "@/lib/remix/projects";
import { lookupRemixRights } from "@/lib/remix/rights";
import { REMIX_OUTPUTS_BUCKET } from "@/lib/remix/outputStorage";
import { storageFileUrl } from "@/lib/remix/storageUrls";
import { fetchWithLimit } from "@/lib/remix/safeFetch";
import { expectMedia } from "@/lib/remix/fileSniff";
import { probeDurationSeconds } from "@/lib/remix/videoFrames";
import { DEMUCS_STEMS } from "@/lib/remix/modelCatalog";
import {
  MAX_STEM_SECONDS,
  STEMS_ACTION_KEY,
  buildDemucsInput,
  isStaleStemLock,
  isStemMode,
  libraryStemPath,
  parseDemucsOutput,
  sortStems,
  stemFolder,
  stemFromFile,
  stemLockPath,
  stemPath,
  referenceStemKey,
  type StemName,
} from "@/lib/remix/stemRules";

const MAX_AUDIO_BYTES = 100 * 1024 * 1024;

export type Stem = { stem: StemName; url: string; method: "ai_separation" };

let configured = false;
function ensureConfigured() {
  if (!configured) {
    fal.config({ credentials: process.env.FAL_AI_KEY! });
    configured = true;
  }
}

// One split per user at a time on this server (a paid, slow provider call).
const busyUsers = new Set<string>();

/** What is split: a finished audio result, or an audio reference the creator added. */
export type StemTarget = { kind: "version" | "reference"; projectId: string; id: string };

export type StemSource = {
  ownerId: string;
  /** Folder key under `<owner>/stems/`: the version id, or `ref-<referenceId>`. */
  key: string;
  bucket: string;
  path: string;
  /** Library asset the stems are copied to when they are made (results only). */
  savedAssetId: string | null;
  noun: "result" | "track";
  mediaType: "audio" | "video";
  /** Length when it is known without opening the file (a reference's measured length, a video result's planned length). */
  seconds: number | null;
};

/** Media a tool accepts (stems, cleanup and sound separation: audio; dubbing: also video). */
export type SourceMedia = "audio" | "audio_or_video";
const accepts = (media: SourceMedia, type: unknown) => type === "audio" || (media === "audio_or_video" && type === "video");

async function ownedAudioVersion(userId: string, projectId: string, versionId: string, media: SourceMedia): Promise<StemSource> {
  const { data, error } = await supabaseAdmin
    .from("remix_versions")
    .select("id, project_id, owner_id, media_type, output_path, saved_asset_id, blueprint_id")
    .eq("id", assertUuid(versionId, "version id"))
    .eq("project_id", assertUuid(projectId, "project id"))
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || data.owner_id !== userId) throw new ProjectError(404, "Version not found.");
  if (!accepts(media, data.media_type)) throw new ProjectError(422, media === "audio" ? "This only works on audio results." : "This only works on audio and video results.");
  return { ownerId: data.owner_id, key: data.id, bucket: REMIX_OUTPUTS_BUCKET, path: data.output_path, savedAssetId: data.saved_asset_id, noun: "result", mediaType: data.media_type, seconds: await plannedSeconds(data.blueprint_id) };
}

/** A result's length from its plan (videos have one; audio results are measured when needed). */
async function plannedSeconds(blueprintId: string | null): Promise<number | null> {
  if (!blueprintId) return null;
  const { data } = await supabaseAdmin.from("remix_blueprints").select("blueprint").eq("id", blueprintId).maybeSingle();
  const duration = (data?.blueprint as { output?: { type?: string; duration?: number } } | null)?.output;
  return duration?.type === "video" && typeof duration.duration === "number" ? duration.duration : null;
}

/**
 * An audio reference, only with the same rights a remix of it needs: an
 * upload must have its rights confirmed; a Library track must still be
 * remixable by this creator (re-checked on every split).
 */
async function ownedAudioReference(userId: string, projectId: string, referenceId: string, checkRights: boolean, media: SourceMedia): Promise<StemSource> {
  const { data, error } = await supabaseAdmin
    .from("remix_references")
    .select("id, project_id, owner_id, media_type, storage_bucket, storage_path, ownership, rights_confirmed, source_asset_id, duration_seconds")
    .eq("id", assertUuid(referenceId, "reference id"))
    .eq("project_id", assertUuid(projectId, "project id"))
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || data.owner_id !== userId) throw new ProjectError(404, "Reference not found.");
  if (!accepts(media, data.media_type)) throw new ProjectError(422, media === "audio" ? "This only works on audio." : "This only works on audio and video.");
  if (checkRights) {
    if (data.ownership === "external" && !data.rights_confirmed) {
      throw new ProjectError(403, "Confirm your rights to this track first.");
    }
    if (data.source_asset_id) {
      const lookup = await lookupRemixRights(userId, data.source_asset_id);
      if (!lookup.found || !lookup.rights.canRemix) throw new ProjectError(403, "You don't have remix rights to this track.");
    }
  }
  const seconds = Number(data.duration_seconds);
  return { ownerId: data.owner_id, key: referenceStemKey(data.id), bucket: data.storage_bucket, path: data.storage_path, savedAssetId: null, noun: "track", mediaType: data.media_type, seconds: seconds > 0 ? seconds : null };
}

/** Resolves an owned result or reference (also used by voice cleanup, sound separation and dubbing). */
export function stemSource(userId: string, target: StemTarget, checkRights: boolean, media: SourceMedia = "audio"): Promise<StemSource> {
  return target.kind === "version"
    ? ownedAudioVersion(userId, target.projectId, target.id, media)
    : ownedAudioReference(userId, target.projectId, target.id, checkRights, media);
}

async function storedStems(ownerId: string, key: string): Promise<Stem[]> {
  const { data, error } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).list(stemFolder(ownerId, key));
  if (error) throw new Error(error.message);
  const stems: Stem[] = [];
  for (const file of data || []) {
    const stem = stemFromFile(file.name);
    if (!stem) continue;
    const url = await storageFileUrl(REMIX_OUTPUTS_BUCKET, stemPath(ownerId, key, stem));
    if (url) stems.push({ stem, url, method: "ai_separation" });
  }
  return sortStems(stems);
}

/** Stems already split for a result or reference, and what a split costs. */
export async function listStems(userId: string, target: StemTarget): Promise<{ stems: Stem[]; credits: number }> {
  const source = await stemSource(userId, target, false);
  return { stems: await storedStems(source.ownerId, source.key), credits: await getActionCost(STEMS_ACTION_KEY) };
}

/**
 * Splits an audio result or reference into stems (fal-ai/demucs). Credits are
 * reserved first and refunded if anything fails. Each source is split once:
 * asking again returns the stored stems without charging.
 */
export async function createStems(userId: string, target: StemTarget, mode: unknown): Promise<{ stems: Stem[]; charged: number }> {
  if (!isStemMode(mode)) throw new ProjectError(400, "Choose 4 stems or 6 stems.");
  if (busyUsers.has(userId)) throw new ProjectError(429, "Another stem split is still running. Try again when it finishes.");
  busyUsers.add(userId);
  try {
    return await split(userId, target, mode);
  } finally {
    busyUsers.delete(userId);
  }
}

/** Takes the version's split marker. False when another live split holds it. */
async function takeStemLock(ownerId: string, versionId: string): Promise<boolean> {
  const path = stemLockPath(ownerId, versionId);
  const body = Buffer.from(JSON.stringify({ lockedAt: new Date().toISOString() }));
  for (let tries = 0; tries < 2; tries++) {
    const { error } = await supabaseAdmin.storage
      .from(REMIX_OUTPUTS_BUCKET)
      .upload(path, body, { contentType: "application/json", upsert: false });
    if (!error) return true;
    // Held: take it over only when it was left behind by a run that died. The
    // listing's timestamp is used, not the file body (downloads can be cached).
    const { data: files } = await supabaseAdmin.storage
      .from(REMIX_OUTPUTS_BUCKET)
      .list(stemFolder(ownerId, versionId), { search: ".lock" });
    const marker = files?.find((f) => f.name === ".lock");
    if (marker && !isStaleStemLock(marker.updated_at ?? marker.created_at, Date.now())) return false;
    await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).remove([path]);
  }
  return false;
}

async function split(userId: string, target: StemTarget, mode: "four" | "six") {
  const v = await stemSource(userId, target, true);
  const existing = await storedStems(v.ownerId, v.key);
  if (existing.length > 0) return { stems: existing, charged: 0 };

  // One split per source across all servers, so a double press can't charge twice.
  if (!(await takeStemLock(v.ownerId, v.key))) {
    throw new ProjectError(409, "These stems are already being split. They will appear here when ready; you won't be charged twice.");
  }
  try {
    // Another split may have finished just before the marker was taken.
    const finished = await storedStems(v.ownerId, v.key);
    if (finished.length > 0) return { stems: finished, charged: 0 };
    return await splitLocked(userId, v, mode);
  } finally {
    await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).remove([stemLockPath(v.ownerId, v.key)]).catch(() => {});
  }
}

async function splitLocked(userId: string, v: StemSource, mode: "four" | "six") {
  const { data: blob, error: downloadError } = await supabaseAdmin.storage.from(v.bucket).download(v.path);
  if (downloadError || !blob) throw new ProjectError(410, `This ${v.noun}'s file is no longer available.`);
  if (blob.size > MAX_AUDIO_BYTES) throw new ProjectError(413, `This ${v.noun} is too large to split.`);
  const seconds = await probeDurationSeconds(Buffer.from(await blob.arrayBuffer())).catch(() => null);
  if (!seconds) throw new ProjectError(422, "The length of this audio could not be read.");
  if (seconds > MAX_STEM_SECONDS) {
    throw new ProjectError(413, `Stems can be split from tracks up to ${MAX_STEM_SECONDS / 60} minutes long.`);
  }

  const cost = await getActionCost(STEMS_ACTION_KEY);
  const reservation = await reserveCredits(userId, STEMS_ACTION_KEY, cost, `Remix stems (${mode === "six" ? 6 : 4})`);
  if (!reservation.success) throw new ProjectError(402, reservation.error);

  const uploaded: string[] = [];
  try {
    const sourceUrl = await storageFileUrl(v.bucket, v.path);
    if (!sourceUrl) throw new Error("Source link failed.");

    ensureConfigured();
    const res = await fal.subscribe(DEMUCS_STEMS.endpoint, { input: buildDemucsInput(sourceUrl, mode) as never, logs: false });
    const parsed = parseDemucsOutput(res.data, mode);
    if (!parsed.ok) throw new Error(parsed.error);

    for (const [stem, url] of parsed.urls) {
      const { buffer } = await fetchWithLimit(url, MAX_AUDIO_BYTES);
      if (!expectMedia(buffer, "audio")) throw new Error(`The ${stem} stem is not a valid audio file.`);
      const path = stemPath(v.ownerId, v.key, stem);
      const { error } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).upload(path, buffer, { contentType: "audio/mpeg", upsert: true });
      if (error) throw new Error(`Stem upload failed: ${error.message}`);
      uploaded.push(path);
    }
  } catch (error) {
    console.error("[remix/stems] split failed", { message: error instanceof Error ? error.message : String(error) });
    await refundCreditReservation(reservation.reservationId, "remix stems failed");
    if (uploaded.length) await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).remove(uploaded).catch(() => {});
    throw new ProjectError(502, "Stem splitting failed. Your credits were refunded.");
  }

  await settleCreditReservation(reservation.reservationId);
  void logFalUsage(DEMUCS_STEMS.endpoint, { user_id: userId, feature: STEMS_ACTION_KEY, duration_seconds: seconds });
  // Already in the Library: the stems join the saved copy.
  if (v.savedAssetId) await saveStemsToAsset(v.ownerId, v.key, v.savedAssetId).catch(() => 0);
  return { stems: await storedStems(v.ownerId, v.key), charged: reservation.reservationId ? cost : 0 };
}

export type LibraryStem = { stem: StemName; storagePath: string; method: "ai_separation" };

/**
 * Copies a version's stems next to its saved Library asset and lists them in
 * the asset's remix_data.stems. Safe to repeat (files are replaced, the list
 * rewritten). Returns how many stems the asset now has.
 */
export async function saveStemsToAsset(ownerId: string, versionId: string, assetId: string): Promise<number> {
  const { data: files, error } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).list(stemFolder(ownerId, versionId));
  if (error) throw new Error(error.message);
  const names = (files || []).map((f) => stemFromFile(f.name)).filter((s): s is StemName => s !== null);
  if (names.length === 0) return 0;

  const saved: LibraryStem[] = [];
  for (const stem of names) {
    const { data: blob, error: readError } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).download(stemPath(ownerId, versionId, stem));
    if (readError || !blob) throw new Error(`The ${stem} stem could not be read.`);
    const storagePath = libraryStemPath(ownerId, assetId, stem);
    const { error: uploadError } = await supabaseAdmin.storage
      .from("assets")
      .upload(storagePath, Buffer.from(await blob.arrayBuffer()), { contentType: "audio/mpeg", upsert: true });
    if (uploadError) throw new Error(`Stem copy failed: ${uploadError.message}`);
    saved.push({ stem, storagePath, method: "ai_separation" });
  }

  const { data: asset, error: assetError } = await supabaseAdmin.from("assets").select("remix_data").eq("id", assetId).maybeSingle();
  if (assetError || !asset) throw new Error("The saved asset could not be updated.");
  const { error: updateError } = await supabaseAdmin
    .from("assets")
    .update({ remix_data: { ...((asset.remix_data as Record<string, unknown>) || {}), stems: sortStems(saved) } })
    .eq("id", assetId);
  if (updateError) throw new Error(`Stem list update failed: ${updateError.message}`);
  return saved.length;
}
