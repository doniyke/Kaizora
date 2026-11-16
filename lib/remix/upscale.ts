import { fal } from "@fal-ai/client";
import sharp from "sharp";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { getActionCost, refundCreditReservation, reserveCredits, settleCreditReservation } from "@/lib/credits";
import { logFalUsage } from "@/lib/ai/genUsage";
import { ProjectError, assertUuid } from "@/lib/remix/projects";
import { REMIX_OUTPUTS_BUCKET } from "@/lib/remix/outputStorage";
import { storageFileUrl } from "@/lib/remix/storageUrls";
import { fetchWithLimit } from "@/lib/remix/safeFetch";
import { expectMedia } from "@/lib/remix/fileSniff";
import { probeDurationSeconds, probeVideoSize } from "@/lib/remix/videoFrames";
import { releaseStorageLock, takeStorageLock } from "@/lib/remix/storageLock";
import { addToolVersion } from "@/lib/remix/toolVersions";
import {
  UPSCALE_NOTE,
  buildUpscaleInput,
  optionsFromFileName,
  upscaleActionKey,
  upscaleCostUsd,
  upscaleFileName,
  upscaleFolder,
  upscaleOptionsSchema,
  upscaleProblem,
  type UpscaleOptions,
} from "@/lib/remix/upscaleRules";

const MAX_SOURCE_BYTES = 200 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 500 * 1024 * 1024;
/** Video is priced per started 5 seconds (the provider charges per second). */
const VIDEO_PRICE_SECONDS = 5;

export type Upscale = { options: UpscaleOptions; file: string; url: string; method: "ai_upscale"; note: string };

let configured = false;
function ensureConfigured() {
  if (!configured) {
    fal.config({ credentials: process.env.FAL_AI_KEY! });
    configured = true;
  }
}

async function ownedVisualVersion(userId: string, projectId: string, versionId: string) {
  const { data, error } = await supabaseAdmin
    .from("remix_versions")
    .select("id, project_id, owner_id, media_type, output_path, saved_asset_id, blueprint_id")
    .eq("id", assertUuid(versionId, "version id"))
    .eq("project_id", assertUuid(projectId, "project id"))
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || data.owner_id !== userId) throw new ProjectError(404, "Version not found.");
  if (data.media_type !== "image" && data.media_type !== "video") throw new ProjectError(422, "Only image and video results can be upscaled.");
  return data;
}

async function storedUpscales(ownerId: string, versionId: string): Promise<Upscale[]> {
  const folder = upscaleFolder(ownerId, versionId);
  const { data, error } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).list(folder);
  if (error) throw new Error(error.message);
  const out: Upscale[] = [];
  for (const file of data || []) {
    const options = optionsFromFileName(file.name);
    if (!options) continue;
    const url = await storageFileUrl(REMIX_OUTPUTS_BUCKET, `${folder}/${file.name}`);
    if (url) out.push({ options, file: file.name, url, method: "ai_upscale", note: UPSCALE_NOTE });
  }
  return out;
}

/** Credits for an upscale: a flat image price, or the video price per started 5 seconds. */
async function creditsFor(options: UpscaleOptions, seconds: number | null): Promise<number> {
  const unit = await getActionCost(upscaleActionKey(options));
  return options.kind === "image" ? unit : unit * Math.max(1, Math.ceil((seconds ?? VIDEO_PRICE_SECONDS) / VIDEO_PRICE_SECONDS));
}

/** Upscales already made for a version, and the price of each option for it. */
export async function listUpscales(userId: string, projectId: string, versionId: string) {
  const v = await ownedVisualVersion(userId, projectId, versionId);
  const seconds = v.media_type === "video" ? await videoSeconds(v.output_path).catch(() => null) : null;
  const prices =
    v.media_type === "image"
      ? { image: await creditsFor({ kind: "image", factor: 2 }, null) }
      : {
          standard: await creditsFor({ kind: "video", level: "standard", target: "4k" }, seconds),
          premium: await creditsFor({ kind: "video", level: "premium", target: "4k" }, seconds),
        };
  return { mediaType: v.media_type as "image" | "video", upscales: await storedUpscales(v.owner_id, v.id), prices, note: UPSCALE_NOTE };
}

async function videoSeconds(path: string): Promise<number | null> {
  const { data } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).download(path);
  return data ? probeDurationSeconds(Buffer.from(await data.arrayBuffer())) : null;
}

// One upscale per user at a time on this server (a paid, slow provider call).
const busyUsers = new Set<string>();

/**
 * Upscales an image or video result. Credits are reserved first and refunded
 * if anything fails. Each option is made once per version: asking again
 * returns it without charging.
 */
export async function createUpscale(userId: string, projectId: string, versionId: string, rawOptions: unknown): Promise<{ upscale: Upscale; charged: number }> {
  const parsed = upscaleOptionsSchema.safeParse(rawOptions);
  if (!parsed.success) throw new ProjectError(400, "Choose a valid upscale option.");
  const options = parsed.data;
  if (busyUsers.has(userId)) throw new ProjectError(429, "Another upscale is still running. Try again when it finishes.");
  busyUsers.add(userId);
  try {
    return await upscaleOnce(userId, projectId, versionId, options);
  } finally {
    busyUsers.delete(userId);
  }
}

async function upscaleOnce(userId: string, projectId: string, versionId: string, options: UpscaleOptions) {
  const v = await ownedVisualVersion(userId, projectId, versionId);
  if (options.kind !== v.media_type) throw new ProjectError(422, `This result is ${v.media_type === "image" ? "an image" : "a video"}.`);
  const file = upscaleFileName(options);
  const folder = upscaleFolder(v.owner_id, v.id);
  const find = async () => (await storedUpscales(v.owner_id, v.id)).find((u) => u.file === file);
  const existing = await find();
  if (existing) return { upscale: existing, charged: 0 };

  // One run per option across all servers: storage refuses a second marker.
  const lock = `.lock-${file}`;
  if (!(await takeStorageLock(REMIX_OUTPUTS_BUCKET, folder, lock))) {
    throw new ProjectError(409, "This upscale is already running. It will appear here when ready; you won't be charged twice.");
  }
  try {
    const finished = await find();
    if (finished) return { upscale: finished, charged: 0 };
    return await runUpscale(userId, v, options, `${folder}/${file}`);
  } finally {
    await releaseStorageLock(REMIX_OUTPUTS_BUCKET, folder, lock);
  }
}

async function runUpscale(
  userId: string,
  v: Awaited<ReturnType<typeof ownedVisualVersion>>,
  options: UpscaleOptions,
  outputPath: string,
) {
  const { data: blob, error: downloadError } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).download(v.output_path);
  if (downloadError || !blob) throw new ProjectError(410, "This result's file is no longer available.");
  if (blob.size > MAX_SOURCE_BYTES) throw new ProjectError(413, "This result is too large to upscale.");
  const bytes = Buffer.from(await blob.arrayBuffer());
  const size =
    options.kind === "image"
      ? await sharp(bytes).metadata().then((m) => ({ width: m.width ?? 0, height: m.height ?? 0 }))
      : await probeVideoSize(bytes);
  const seconds = options.kind === "video" ? await probeDurationSeconds(bytes).catch(() => null) : null;
  const problem = upscaleProblem(options, { ...size, seconds });
  if (problem) throw new ProjectError(422, problem);

  // Labels and logos the creator kept steer the image model choice.
  const { data: bp } = v.blueprint_id
    ? await supabaseAdmin.from("remix_blueprints").select("blueprint").eq("id", v.blueprint_id).maybeSingle()
    : { data: null };
  const keeps = Object.keys((bp?.blueprint as { preserve?: Record<string, string> } | null)?.preserve ?? {});

  const action = upscaleActionKey(options);
  const cost = await creditsFor(options, seconds);
  const reservation = await reserveCredits(userId, action, cost, `Remix upscale (${upscaleFileName(options)})`);
  if (!reservation.success) throw new ProjectError(402, reservation.error);

  let uploaded = false;
  try {
    const sourceUrl = await storageFileUrl(REMIX_OUTPUTS_BUCKET, v.output_path);
    if (!sourceUrl) throw new Error("Source link failed.");
    const { endpoint, input } = buildUpscaleInput(options, sourceUrl, size, keeps);
    ensureConfigured();
    const res = await fal.subscribe(endpoint, { input: input as never, logs: false });
    const out = res.data as { video?: { url?: string }; image?: { url?: string } };
    const url = options.kind === "video" ? out?.video?.url : out?.image?.url;
    if (!url || !/^https:\/\//.test(url)) throw new Error("The upscaler returned no file.");
    const { buffer } = await fetchWithLimit(url, MAX_OUTPUT_BYTES);
    if (!expectMedia(buffer, options.kind)) throw new Error("The upscaled file is not valid.");
    const { error } = await supabaseAdmin.storage
      .from(REMIX_OUTPUTS_BUCKET)
      .upload(outputPath, buffer, { contentType: options.kind === "video" ? "video/mp4" : "image/png", upsert: true });
    if (error) throw new Error(`Upscale upload failed: ${error.message}`);
    uploaded = true;
    void logFalUsage(endpoint, { user_id: userId, feature: action, units: upscaleCostUsd(options, { ...size, seconds }) });
  } catch (error) {
    console.error("[remix/upscale] failed", { message: error instanceof Error ? error.message : String(error) });
    await refundCreditReservation(reservation.reservationId, "remix upscale failed");
    if (uploaded) await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).remove([outputPath]).catch(() => {});
    throw new ProjectError(502, "Upscaling failed. Your credits were refunded.");
  }

  await settleCreditReservation(reservation.reservationId);
  if (v.saved_asset_id) await saveUpscalesToAsset(v.owner_id, v.id, v.saved_asset_id).catch(() => 0);
  const made = (await storedUpscales(v.owner_id, v.id)).find((u) => u.file === upscaleFileName(options));
  if (!made) throw new Error("Upscale link failed.");
  // The upscaled file becomes a version under this one (toolVersions.ts).
  const label = options.kind === "image" ? `Upscaled ${options.factor}×` : `Upscaled ${options.target === "4k" ? "4K" : "1080p"}`;
  const version_id = await addToolVersion({ ownerId: v.owner_id, sourceVersionId: v.id, url: made.url, mediaType: v.media_type === "image" ? "image" : "video", label });
  return { upscale: made, version_id, charged: reservation.reservationId ? cost : 0 };
}

/**
 * Copies a version's upscales next to its saved Library asset and lists them
 * in remix_data.upscales. Safe to repeat. Returns how many the asset has.
 */
export async function saveUpscalesToAsset(ownerId: string, versionId: string, assetId: string): Promise<number> {
  const folder = upscaleFolder(ownerId, versionId);
  const { data: files, error } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).list(folder);
  if (error) throw new Error(error.message);
  const saved: Array<{ file: string; storagePath: string; method: "ai_upscale" }> = [];
  for (const f of files || []) {
    if (!optionsFromFileName(f.name)) continue;
    const { data: blob, error: readError } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).download(`${folder}/${f.name}`);
    if (readError || !blob) throw new Error(`The upscale ${f.name} could not be read.`);
    const storagePath = `remixed/${ownerId}/${assetId}_upscaled/${f.name}`;
    const { error: uploadError } = await supabaseAdmin.storage
      .from("assets")
      .upload(storagePath, Buffer.from(await blob.arrayBuffer()), { contentType: f.name.endsWith(".mp4") ? "video/mp4" : "image/png", upsert: true });
    if (uploadError) throw new Error(`Upscale copy failed: ${uploadError.message}`);
    saved.push({ file: f.name, storagePath, method: "ai_upscale" });
  }
  if (saved.length === 0) return 0;
  const { data: asset } = await supabaseAdmin.from("assets").select("remix_data").eq("id", assetId).maybeSingle();
  if (!asset) throw new Error("The saved asset could not be updated.");
  const { error: updateError } = await supabaseAdmin
    .from("assets")
    .update({ remix_data: { ...((asset.remix_data as Record<string, unknown>) || {}), upscales: saved } })
    .eq("id", assetId);
  if (updateError) throw new Error(`Upscale list update failed: ${updateError.message}`);
  return saved.length;
}
