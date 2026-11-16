// Watermarked previews of submitted work, made on the server from the
// original in the private bucket:
//
//   photo → at most 1600 px, JPEG, watermark composited by sharp
//   video → at most 1280 px, H.264/AAC MP4 that streams, watermark overlaid by ffmpeg
//   audio → AAC with a soft tone every eight seconds
//
// The brand reviews these. The original only becomes downloadable once the
// payment is released.

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { ensureMediaTooling } from "@/app/api/decision-layer/utils/frame-extractor";
import { ffmpegToFile, thumbnailFromImage, videoThumbnail } from "@/lib/agency/probe";
import { signedUrl, uploadBuffer, uploadFile, WORKER_URL_TTL_SECONDS } from "@/lib/agency/storage";
import { DELIVERIES_BUCKET } from "@/lib/campaigns/data";
import { previewSize, watermarkSvg } from "@/lib/campaigns/watermark";

const IMAGE_MAX_EDGE = 1600;
const VIDEO_MAX_EDGE = 1280;

export interface RenderedPreview {
  previewPath: string | null;
  thumbnailPath: string | null;
}

/** Preview objects sit next to the original: <original>.preview.mp4, <original>.thumb.jpg. */
function siblingPath(originalPath: string, suffix: string): string {
  return `${originalPath}.${suffix}`;
}

async function watermarkPng(width: number, height: number): Promise<Buffer> {
  return sharp(Buffer.from(watermarkSvg(width, height))).png().toBuffer();
}

/**
 * `watermark: false` for what the brand's own agent made from the brand's own files (Charles
 * 2026-11-16: "this [is] something that Kaizora generated for itself and not by a creator"): the
 * preview is still made (it streams, it has a thumbnail), just without the mark.
 */
export async function renderImagePreview(originalPath: string, original: Buffer, watermark = true): Promise<RenderedPreview> {
  const base = sharp(original, { failOn: "none" }).rotate();
  const metadata = await base.metadata();
  // .rotate() turns EXIF-rotated photos upright; swap the sides to match.
  const sideways = (metadata.orientation ?? 1) >= 5;
  const width = (sideways ? metadata.height : metadata.width) ?? IMAGE_MAX_EDGE;
  const height = (sideways ? metadata.width : metadata.height) ?? IMAGE_MAX_EDGE;
  const size = previewSize(width, height, IMAGE_MAX_EDGE);

  const resized = await sharp(original, { failOn: "none" })
    .rotate()
    .resize(size.width, size.height, { fit: "fill" })
    .toBuffer();
  const preview = watermark
    ? await sharp(resized)
        .composite([{ input: await watermarkPng(size.width, size.height), top: 0, left: 0 }])
        .jpeg({ quality: 80 })
        .toBuffer()
    : await sharp(resized).jpeg({ quality: 88 }).toBuffer();

  const previewPath = siblingPath(originalPath, "preview.jpg");
  const thumbnailPath = siblingPath(originalPath, "thumb.jpg");
  await uploadBuffer(previewPath, preview, "image/jpeg", DELIVERIES_BUCKET);
  await uploadBuffer(thumbnailPath, await thumbnailFromImage(preview), "image/jpeg", DELIVERIES_BUCKET);
  return { previewPath, thumbnailPath };
}

export async function renderVideoPreview(
  originalPath: string,
  shape: { width: number | null; height: number | null; durationSeconds: number | null; hasAudio: boolean },
  watermark = true,
): Promise<RenderedPreview> {
  ensureMediaTooling();
  const size = previewSize(shape.width || 1280, shape.height || 720, VIDEO_MAX_EDGE);
  const dir = await mkdtemp(join(tmpdir(), "kz-preview-"));
  try {
    const overlay = join(dir, "watermark.png");
    const output = join(dir, "preview.mp4");
    if (watermark) await writeFile(overlay, await watermarkPng(size.width, size.height));
    const url = await signedUrl(originalPath, WORKER_URL_TTL_SECONDS, DELIVERIES_BUCKET);

    await ffmpegToFile(
      [
        "-v", "error", "-y",
        "-i", url,
        ...(watermark
          ? ["-i", overlay, "-filter_complex", `[0:v]scale=${size.width}:${size.height},setsar=1[base];[base][1:v]overlay=0:0:format=auto[v]`]
          : ["-filter_complex", `[0:v]scale=${size.width}:${size.height},setsar=1[v]`]),
        "-map", "[v]",
        ...(shape.hasAudio ? ["-map", "0:a:0?", "-c:a", "aac", "-b:a", "128k"] : ["-an"]),
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "28", "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
        output,
      ],
      Math.max(10 * 60_000, (shape.durationSeconds ?? 60) * 6 * 1000),
    );

    const previewPath = siblingPath(originalPath, "preview.mp4");
    await uploadFile(previewPath, output, "video/mp4", DELIVERIES_BUCKET);

    // The thumbnail comes from the watermarked preview, never the original.
    const frame = await videoThumbnail(previewPath, shape.durationSeconds, DELIVERIES_BUCKET).catch(() => null);
    let thumbnailPath: string | null = null;
    if (frame) {
      thumbnailPath = siblingPath(originalPath, "thumb.jpg");
      await uploadBuffer(thumbnailPath, frame, "image/jpeg", DELIVERIES_BUCKET);
    }
    return { previewPath, thumbnailPath };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function renderAudioPreview(originalPath: string, durationSeconds: number | null, watermark = true): Promise<RenderedPreview> {
  ensureMediaTooling();
  const dir = await mkdtemp(join(tmpdir(), "kz-preview-"));
  try {
    const output = join(dir, "preview.m4a");
    const url = await signedUrl(originalPath, WORKER_URL_TTL_SECONDS, DELIVERIES_BUCKET);
    const timeout = Math.max(5 * 60_000, (durationSeconds ?? 60) * 4 * 1000);
    if (!watermark) {
      await ffmpegToFile(["-v", "error", "-y", "-i", url, "-vn", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", output], timeout);
    } else try {
      // A quiet 880 Hz tone for 0.35 s every 8 s: obvious on a listen, easy to review through.
      await ffmpegToFile(
        [
          "-v", "error", "-y",
          "-i", url,
          "-f", "lavfi", "-i", "sine=frequency=880:sample_rate=44100",
          "-filter_complex",
          "[1:a]volume='if(lt(mod(t,8),0.35),0.12,0)':eval=frame[tone];[0:a][tone]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[a]",
          "-map", "[a]",
          "-c:a", "aac", "-b:a", "96k",
          "-movflags", "+faststart",
          output,
        ],
        timeout,
      );
    } catch (error) {
      // An older ffmpeg without amix's normalize option: a plain low-bitrate copy still protects the master.
      console.warn("[campaigns/preview] audio watermark failed, using a plain preview", error);
      await ffmpegToFile(
        ["-v", "error", "-y", "-i", url, "-vn", "-ac", "1", "-c:a", "aac", "-b:a", "64k", "-movflags", "+faststart", output],
        timeout,
      );
    }
    const previewPath = siblingPath(originalPath, "preview.m4a");
    await uploadFile(previewPath, output, "audio/mp4", DELIVERIES_BUCKET);
    return { previewPath, thumbnailPath: null };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** For the paths a preview job made, so a re-run or a removed submission can clean up. */
export function previewObjectPaths(originalPath: string): string[] {
  return ["preview.jpg", "preview.mp4", "preview.m4a", "thumb.jpg"].map((suffix) => siblingPath(originalPath, suffix));
}
