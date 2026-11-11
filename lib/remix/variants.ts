import sharp from "sharp";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { ProjectError, assertUuid } from "@/lib/remix/projects";
import { REMIX_OUTPUTS_BUCKET } from "@/lib/remix/outputStorage";
import { storageFileUrl } from "@/lib/remix/storageUrls";
import { cropVideo, extractVideoFrames, probeVideoSize } from "@/lib/remix/videoFrames";
import { CHECKED_FRAME_FRACTIONS } from "@/lib/remix/checkRules";
import {
  POSTER_FRACTION,
  STILL_FILES,
  THUMBNAIL_WIDTH,
  VARIANT_RATIOS,
  centerCrop,
  keyframeFile,
  stillPath,
  isVariantRatio,
  ratioFromSlug,
  variantFolder,
  variantPath,
  videoCropArgs,
  type StillFile,
  type VariantRatio,
} from "@/lib/remix/variantRules";

// Results are at most 15s of 1080p video, so this is generous.
const MAX_SOURCE_BYTES = 200 * 1024 * 1024;

export type Variant = { ratio: VariantRatio; url: string; method: "crop" };

// One crop or extraction per user at a time on this server (FFmpeg is CPU-heavy).
const busyUsers = new Set<string>();
async function oneAtATime<T>(userId: string, run: () => Promise<T>): Promise<T> {
  if (busyUsers.has(userId)) throw new ProjectError(429, "Another reframe is still running. Try again when it finishes.");
  busyUsers.add(userId);
  try {
    return await run();
  } finally {
    busyUsers.delete(userId);
  }
}

async function ownedVersion(userId: string, projectId: string, versionId: string) {
  const { data, error } = await supabaseAdmin
    .from("remix_versions")
    .select("id, project_id, owner_id, media_type, output_path")
    .eq("id", assertUuid(versionId, "version id"))
    .eq("project_id", assertUuid(projectId, "project id"))
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || data.owner_id !== userId) throw new ProjectError(404, "Version not found.");
  return data;
}

/** Crops already made for a version (each a signed, private link). */
export async function listVariants(userId: string, projectId: string, versionId: string): Promise<Variant[]> {
  const v = await ownedVersion(userId, projectId, versionId);
  const { data, error } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).list(variantFolder(v.owner_id, v.id));
  if (error) throw new Error(error.message);

  const variants: Variant[] = [];
  for (const file of data || []) {
    const ratio = ratioFromSlug(file.name.split(".")[0]);
    if (!ratio) continue;
    const url = await storageFileUrl(REMIX_OUTPUTS_BUCKET, `${variantFolder(v.owner_id, v.id)}/${file.name}`);
    if (url) variants.push({ ratio, url, method: "crop" });
  }
  return variants.sort((a, b) => VARIANT_RATIOS.indexOf(a.ratio) - VARIANT_RATIOS.indexOf(b.ratio));
}

/**
 * Centre-crops a version's image or video to `ratio` and stores it beside the
 * version. Free: no model runs. Re-cropping the same ratio replaces the file.
 */
export async function createVariant(userId: string, projectId: string, versionId: string, ratio: unknown): Promise<Variant> {
  return oneAtATime(userId, () => cropVersion(userId, projectId, versionId, ratio));
}

/**
 * Every other shape of a new image or video result, made automatically (free
 * centre crops). Best-effort: a shape that fails, or is the result's own, is skipped.
 */
export async function autoShapes(userId: string, projectId: string, versionId: string): Promise<void> {
  for (const ratio of VARIANT_RATIOS) {
    try {
      await cropVersion(userId, projectId, versionId, ratio);
    } catch (error) {
      // "Already this shape" (422) is expected for the result's own ratio.
      if (!(error instanceof ProjectError && error.status === 422)) {
        console.warn("[remix] auto shape skipped:", ratio, error instanceof Error ? error.message : error);
      }
    }
  }
}

async function cropVersion(userId: string, projectId: string, versionId: string, ratio: unknown): Promise<Variant> {
  if (!isVariantRatio(ratio)) throw new ProjectError(400, `Choose one of ${VARIANT_RATIOS.join(", ")}.`);
  const v = await ownedVersion(userId, projectId, versionId);
  if (v.media_type !== "image" && v.media_type !== "video") {
    throw new ProjectError(422, "Only image and video results can be reframed.");
  }

  const { data: blob, error: downloadError } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).download(v.output_path);
  if (downloadError || !blob) throw new ProjectError(410, "This result's file is no longer available.");
  if (blob.size > MAX_SOURCE_BYTES) throw new ProjectError(413, "This result is too large to reframe.");
  const source = Buffer.from(await blob.arrayBuffer());

  let output: Buffer;
  let ext: string;
  let contentType: string;
  if (v.media_type === "image") {
    const meta = await sharp(source).metadata();
    const rect = centerCrop(meta.width ?? 0, meta.height ?? 0, ratio);
    if (!rect) throw new ProjectError(422, `This result is already ${ratio}.`);
    output = await sharp(source).extract(rect).png().toBuffer();
    ext = "png";
    contentType = "image/png";
  } else {
    const size = await probeVideoSize(source);
    const rect = centerCrop(size.width, size.height, ratio);
    if (!rect) throw new ProjectError(422, `This result is already ${ratio}.`);
    output = await cropVideo(source, (input, out) => videoCropArgs(input, out, rect));
    ext = "mp4";
    contentType = "video/mp4";
  }

  const path = variantPath(v.owner_id, v.id, ratio, ext);
  const { error: uploadError } = await supabaseAdmin.storage
    .from(REMIX_OUTPUTS_BUCKET)
    .upload(path, output, { contentType, upsert: true });
  if (uploadError) throw new Error(`Variant upload failed: ${uploadError.message}`);

  const url = await storageFileUrl(REMIX_OUTPUTS_BUCKET, path);
  if (!url) throw new Error("Variant link failed.");
  return { ratio, url, method: "crop" };
}

export type Still = { file: StillFile; kind: "thumbnail" | "poster" | "keyframe"; url: string; method: "extracted" };

const stillKind = (file: StillFile): Still["kind"] =>
  file === "thumbnail.jpg" ? "thumbnail" : file === "poster.jpg" ? "poster" : "keyframe";

const thumbnail = (image: Buffer) =>
  sharp(image).rotate().resize({ width: THUMBNAIL_WIDTH, withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();

/** The poster and keyframes already extracted for a video version. */
export async function listStills(userId: string, projectId: string, versionId: string): Promise<Still[]> {
  const v = await ownedVersion(userId, projectId, versionId);
  const { data, error } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).list(variantFolder(v.owner_id, v.id));
  if (error) throw new Error(error.message);
  const names = new Set((data || []).map((f) => f.name));
  const stills: Still[] = [];
  for (const file of STILL_FILES) {
    if (!names.has(file)) continue;
    const url = await storageFileUrl(REMIX_OUTPUTS_BUCKET, stillPath(v.owner_id, v.id, file));
    if (url) stills.push({ file, kind: stillKind(file), url, method: "extracted" });
  }
  return stills;
}

/** Video: thumbnail, full-size poster (JPEG) and the three checked frames (PNG). Image: a thumbnail. Free. */
export async function createStills(userId: string, projectId: string, versionId: string): Promise<Still[]> {
  return oneAtATime(userId, () => extractStills(userId, projectId, versionId));
}

/**
 * Thumbnail, poster and keyframes made automatically for a new image or video
 * result. Free and best-effort: a failure is logged and never fails the job.
 */
export async function autoStills(userId: string, projectId: string, versionId: string): Promise<void> {
  try {
    await extractStills(userId, projectId, versionId);
  } catch (error) {
    console.warn("[remix] auto stills skipped:", error instanceof Error ? error.message : error);
  }
}

async function extractStills(userId: string, projectId: string, versionId: string): Promise<Still[]> {
  const v = await ownedVersion(userId, projectId, versionId);
  if (v.media_type === "audio") throw new ProjectError(422, "Thumbnails, posters and keyframes are for image and video results.");

  const { data: blob, error: downloadError } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).download(v.output_path);
  if (downloadError || !blob) throw new ProjectError(410, "This result's file is no longer available.");
  if (blob.size > MAX_SOURCE_BYTES) throw new ProjectError(413, "This result is too large to process.");
  const source = Buffer.from(await blob.arrayBuffer());

  let files: Array<[StillFile, Buffer, string]>;
  if (v.media_type === "image") {
    files = [["thumbnail.jpg", await thumbnail(source), "image/jpeg"]];
  } else {
    const [poster, ...keyframes] = await extractVideoFrames(source, [POSTER_FRACTION, ...CHECKED_FRAME_FRACTIONS], null);
    files = [
      ["thumbnail.jpg", await thumbnail(poster), "image/jpeg"],
      ["poster.jpg", await sharp(poster).jpeg({ quality: 90 }).toBuffer(), "image/jpeg"],
      ...CHECKED_FRAME_FRACTIONS.map((f, i): [StillFile, Buffer, string] => [keyframeFile(f), keyframes[i], "image/png"]),
    ];
  }

  const stills: Still[] = [];
  for (const [file, bytes, contentType] of files) {
    const path = stillPath(v.owner_id, v.id, file);
    const { error } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).upload(path, bytes, { contentType, upsert: true });
    if (error) throw new Error(`Still upload failed: ${error.message}`);
    const url = await storageFileUrl(REMIX_OUTPUTS_BUCKET, path);
    if (url) stills.push({ file, kind: stillKind(file), url, method: "extracted" });
  }
  return stills;
}
