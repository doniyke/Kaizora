// Upscaling a finished image or video result (§15: a conversion, never a new
// generation, and labelled so). Models verified on fal.ai 2026-10-30:
//  - video Standard: fal-ai/bytedance-upscaler/upscale/video, "aigc" preset
//    (made for AI-generated video): $0.0072/s at 1080p, $0.0288/s at 4K (≤30 fps)
//  - video Premium: topaz/upscale/video/generative, Starlight Precise 2.6
//    (fal's pick for AI video): $1.20 per 10 s up to 1080p, $2.60 per 10 s at 4K
//  - image: topaz/upscale/image/precision: $0.08 per started 24 MP of output;
//    "Text Refine" keeps labels and logo text sharp
// Pure, so it is tested directly.

import { z } from "zod";

export const VIDEO_UPSCALE_LEVELS = ["standard", "premium"] as const;
export const VIDEO_UPSCALE_TARGETS = ["1080p", "4k"] as const;
export const IMAGE_UPSCALE_FACTORS = [2, 4] as const;

export const upscaleOptionsSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("video"), level: z.enum(VIDEO_UPSCALE_LEVELS), target: z.enum(VIDEO_UPSCALE_TARGETS) }).strict(),
  z.object({ kind: z.literal("image"), factor: z.union([z.literal(2), z.literal(4)]) }).strict(),
]);
export type UpscaleOptions = z.infer<typeof upscaleOptionsSchema>;

export const UPSCALE_MODELS = {
  videoStandard: "fal-ai/bytedance-upscaler/upscale/video",
  videoPremium: "topaz/upscale/video/generative",
  image: "topaz/upscale/image/precision",
} as const;

/** Superadmin-editable credit rows (fallbacks in creditPricing.ts). */
export function upscaleActionKey(options: UpscaleOptions): string {
  return options.kind === "image" ? "remix_project_upscale_image" : `remix_project_upscale_video_${options.level}`;
}

/** Longest result that is upscaled (a run must finish inside the route's time limit). */
export const MAX_UPSCALE_VIDEO_SECONDS = 15;

/**
 * A "15 s" video file reads a hair longer than its length (Wan makes 241 frames at 16 fps = 15.06 s; the
 * sound can run a few hundredths past the picture). Charles 2026-11-19: "Not sure why upscale didn't work"
 * on a 15 s video ("Videos up to 15 seconds can be upscaled", priced 16 credits for 4 blocks of 5 s).
 * Up to this much over a whole length counts as that length, for the limit and the price. Kept small so
 * Premium (Topaz 4K, $0.26/s) stays ≥40% margin at the cheapest credit even on a 5.15 s clip.
 */
export const UPSCALE_LENGTH_SLACK_SECONDS = 0.15;

/** The length an upscale is judged and priced by: the file's length less the slack (never below 0). */
export function upscaleSeconds(seconds: number): number {
  return Math.max(0, seconds - UPSCALE_LENGTH_SLACK_SECONDS);
}

/** Video is priced per started 5 seconds (the provider charges per second). */
export const UPSCALE_VIDEO_PRICE_SECONDS = 5;

/** How many 5 s blocks a video upscale is charged (one when the length is unknown). */
export function upscaleVideoBlocks(seconds: number | null): number {
  return Math.max(1, Math.ceil(upscaleSeconds(seconds ?? UPSCALE_VIDEO_PRICE_SECONDS) / UPSCALE_VIDEO_PRICE_SECONDS));
}

const TARGET_HEIGHT = { "1080p": 1080, "4k": 2160 } as const;

/** File name of one upscale beside its version, e.g. "video-premium-4k.mp4", "image-4x.png". */
export function upscaleFileName(options: UpscaleOptions): string {
  return options.kind === "image" ? `image-${options.factor}x.png` : `video-${options.level}-${options.target}.mp4`;
}

/** Options back from a stored file name, or null for anything else. */
export function optionsFromFileName(name: string): UpscaleOptions | null {
  const img = /^image-(2|4)x\.png$/.exec(name);
  if (img) return { kind: "image", factor: Number(img[1]) as 2 | 4 };
  const vid = /^video-(standard|premium)-(1080p|4k)\.mp4$/.exec(name);
  return vid ? { kind: "video", level: vid[1] as "standard" | "premium", target: vid[2] as "1080p" | "4k" } : null;
}

export function upscaleFolder(ownerId: string, versionId: string): string {
  return `${ownerId}/upscaled/${versionId}`;
}

/** Why this upscale can't run on a source of this size, or null. */
export function upscaleProblem(options: UpscaleOptions, source: { width: number; height: number; seconds?: number | null }): string | null {
  if (options.kind === "image") {
    const megapixels = (source.width * options.factor * source.height * options.factor) / 1_000_000;
    return megapixels > 72 ? "That would be larger than 72 megapixels. Choose 2× instead." : null;
  }
  if (!source.seconds) return "This video's length couldn't be read, so it can't be upscaled. Try again in a moment.";
  if (upscaleSeconds(source.seconds) > MAX_UPSCALE_VIDEO_SECONDS) return `Videos up to ${MAX_UPSCALE_VIDEO_SECONDS} seconds can be upscaled.`;
  if (Math.min(source.width, source.height) >= TARGET_HEIGHT[options.target]) return `This video is already ${options.target} or larger.`;
  return null;
}

/**
 * The provider request. The short side of the frame reaches the target
 * (1080 or 2160 pixels), so portrait and landscape videos both come out right.
 */
export function buildUpscaleInput(
  options: UpscaleOptions,
  sourceUrl: string,
  source: { width: number; height: number },
  keeps: readonly string[] = [],
): { endpoint: string; input: Record<string, unknown> } {
  if (options.kind === "image") {
    // Labels and logos stay legible with Text Refine; otherwise the high-fidelity model keeps detail true to the result.
    const model = keeps.includes("logo") || keeps.includes("product") ? "Text Refine" : "High Fidelity V3";
    return {
      endpoint: UPSCALE_MODELS.image,
      input: { image_url: sourceUrl, model, upscale_factor: options.factor, output_format: "png", face_enhancement: true, face_enhancement_creativity: 0 },
    };
  }
  if (options.level === "standard") {
    return {
      endpoint: UPSCALE_MODELS.videoStandard,
      input: { video_url: sourceUrl, target_resolution: options.target, enhancement_preset: "aigc", enhancement_tier: "standard", fidelity: "high", target_fps: 24 },
    };
  }
  const factor = Math.min(4, Math.max(1, Math.round((TARGET_HEIGHT[options.target] / Math.min(source.width, source.height)) * 100) / 100));
  return {
    endpoint: UPSCALE_MODELS.videoPremium,
    input: { video_url: sourceUrl, model: "Starlight Precise 2.6", upscale_factor: factor, H264_output: true },
  };
}

/** What the provider charges us, for usage logs (USD). */
export function upscaleCostUsd(options: UpscaleOptions, source: { width: number; height: number; seconds?: number | null }): number {
  if (options.kind === "image") {
    const mp = (source.width * options.factor * source.height * options.factor) / 1_000_000;
    return Math.ceil(mp / 24) * 0.08;
  }
  const seconds = source.seconds ?? 0;
  const rate = options.level === "standard" ? (options.target === "4k" ? 0.0288 : 0.0072) : options.target === "4k" ? 0.26 : 0.12;
  return Math.round(rate * seconds * 10000) / 10000;
}

export const UPSCALE_NOTE = "Upscaled by AI from this result: sharper and larger, not regenerated. Small details can still differ slightly.";
