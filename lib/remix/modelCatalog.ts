// Remix Studio model catalog and router. Every capability here was checked
// against the provider's published API before being listed; update an entry
// only after re-checking the provider docs. Pure — no server imports.

export type ImageModel = {
  id: string;
  provider: "fal";
  /** Provider endpoint id. */
  endpoint: string;
  label: string;
  maxReferences: number;
  aspectRatios: readonly string[];
  resolutions: readonly string[];
  supportsSeed: boolean;
  /** Provider price per output image, by resolution (USD). */
  costUsdByResolution: Record<string, number | null>;
  /** Where/when the facts above were verified. */
  verified: string;
};

// fal-ai/nano-banana-pro/edit — verified 2026-10-27 on fal.ai:
// image_urls (≤14 references), prompt, aspect_ratio, resolution 1K/2K/4K,
// seed, output_format; "$0.15 per image", 4K "double the standard rate".
// 2K price is not stated separately; treated as unknown, not guessed.
export const NANO_BANANA_PRO_EDIT: ImageModel = {
  id: "nano-banana-pro-edit",
  provider: "fal",
  endpoint: "fal-ai/nano-banana-pro/edit",
  label: "Multi-reference image remix",
  maxReferences: 14,
  aspectRatios: ["1:1", "4:5", "3:4", "2:3", "9:16", "16:9", "3:2", "4:3", "21:9"],
  resolutions: ["1K", "2K", "4K"],
  supportsSeed: true,
  costUsdByResolution: { "1K": 0.15, "2K": null, "4K": 0.3 },
  verified: "fal.ai model page and API schema, 2026-10-27",
};

// google/nano-banana-2.1/edit — verified 2026-11-03 on fal.ai (API schema):
// image_urls (≤14 references), prompt, aspect_ratio (auto, 21:9 … 1:8),
// resolution 1K/2K/4K, seed, num_images, output_format. Billed per token;
// fal's own measurement (16:9, short prompt): 2K $0.0593, 4K $0.1335; 1K not
// published per image. fal positions it as the efficiency option next to Pro,
// so it is the backup, not the first choice.
export const NANO_BANANA_21_EDIT: ImageModel = {
  id: "nano-banana-2-1-edit",
  provider: "fal",
  endpoint: "google/nano-banana-2.1/edit",
  label: "Multi-reference image remix (backup)",
  maxReferences: 14,
  aspectRatios: ["1:1", "4:5", "3:4", "2:3", "9:16", "16:9", "3:2", "4:3", "21:9"],
  resolutions: ["1K", "2K", "4K"],
  supportsSeed: true,
  costUsdByResolution: { "1K": null, "2K": 0.0593, "4K": 0.1335 },
  verified: "fal.ai API schema and fal comparison article, 2026-11-03",
};

/** Best first: the router tries them in this order (orchestrationRules.ts). */
export const IMAGE_MODELS: readonly ImageModel[] = [NANO_BANANA_PRO_EDIT, NANO_BANANA_21_EDIT];

/**
 * What the creator chose to pay for. Premium = the best model first (today's
 * behaviour, also when unset); Standard and Budget put the cheaper model first.
 */
export const QUALITY_TIERS = ["budget", "standard", "premium"] as const;
export type QualityTier = (typeof QUALITY_TIERS)[number];

/** The route reordered for the tier: cheaper models first below Premium, in the order given (same models, nothing dropped). */
function cheapestFirst<M>(models: readonly M[], cheap: readonly M[], quality: QualityTier | undefined): readonly M[] {
  if (!quality || quality === "premium") return models;
  return [...cheap.filter((m) => models.includes(m)), ...models.filter((m) => !cheap.includes(m))];
}

export type RouteRequest = {
  referenceCount: number;
  aspectRatio: string;
  resolution: string;
  quality?: QualityTier;
};

export type RouteResult =
  | { ok: true; model: ImageModel }
  | { ok: false; reason: string };

export type ImageRouteResult =
  | { ok: true; models: readonly ImageModel[] }
  | { ok: false; reason: string };

/**
 * Every image model that can honour the blueprint, best first. Never offers
 * a model that cannot — it says why instead.
 */
export function routeImageModels(req: RouteRequest): ImageRouteResult {
  if (req.referenceCount < 1) return { ok: false, reason: "At least one reference is required." };

  const candidates = IMAGE_MODELS.filter(
    (m) =>
      req.referenceCount <= m.maxReferences &&
      m.aspectRatios.includes(req.aspectRatio) &&
      m.resolutions.includes(req.resolution),
  );
  // Budget images start on Nano Banana 2.1 (fal's efficiency model); Standard keeps Pro.
  if (candidates.length > 0) return { ok: true, models: cheapestFirst(candidates, [NANO_BANANA_21_EDIT], req.quality === "budget" ? "budget" : undefined) };

  const maxRefs = Math.max(...IMAGE_MODELS.map((m) => m.maxReferences));
  if (req.referenceCount > maxRefs) {
    return { ok: false, reason: `Too many references: the image model accepts at most ${maxRefs}.` };
  }
  return { ok: false, reason: `No image model supports ${req.aspectRatio} at ${req.resolution}.` };
}

/** The first choice for the blueprint (see routeImageModels for the full order). */
export function routeImageModel(req: RouteRequest): RouteResult {
  const route = routeImageModels(req);
  return route.ok ? { ok: true, model: route.models[0] } : route;
}

// ── Video ───────────────────────────────────────────────────

export type VideoModel = {
  id: string;
  provider: "fal";
  endpoint: string;
  label: string;
  maxImages: number;
  maxVideos: number;
  maxAudios: number;
  maxTotalReferences: number;
  durations: readonly number[];
  resolutions: readonly string[];
  aspectRatios: readonly string[];
  supportsSeed: boolean;
  /** Longest combined length of the video references, and of the audio references, it accepts. */
  maxReferenceSeconds: number;
  /** USD per output second at 720p (standard tier); other resolutions unpublished per second. */
  costUsdPerSecond720p: { withoutVideoReference: number; withVideoReference: number };
  verified: string;
  /** How the fal input is shaped (Seedance when unset). */
  input?: "wan" | "minimax";
  /** Only offered on Budget (cheaper, 480p models; Charles 2026-11-07 asked to try fal's Chinese models). */
  budgetOnly?: boolean;
};

// bytedance/seedance-2.0/reference-to-video — verified 2026-10-27 on fal.ai:
// image_urls ≤9, video_urls ≤3 (2–15s total, <50MB), audio_urls ≤3, ≤12 files;
// duration auto|4–15; resolution 480p/720p/1080p/4k (4K not offered by Kaizora);
// aspect_ratio auto/21:9/16:9/4:3/1:1/3:4/9:16; generate_audio (same cost); no seed input.
// 720p: "$0.3024 / sec", with video input "$0.1814 / sec".
export const SEEDANCE_REFERENCE_TO_VIDEO: VideoModel = {
  id: "seedance-2-reference-to-video",
  provider: "fal",
  endpoint: "bytedance/seedance-2.0/reference-to-video",
  label: "Reference-driven video",
  maxImages: 9,
  maxVideos: 3,
  maxAudios: 3,
  maxTotalReferences: 12,
  durations: [5, 10, 15],
  resolutions: ["480p", "720p", "1080p"],
  aspectRatios: ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"],
  supportsSeed: false,
  maxReferenceSeconds: 15,
  costUsdPerSecond720p: { withoutVideoReference: 0.3024, withVideoReference: 0.1814 },
  verified: "fal.ai model page and API schema, 2026-10-27",
};

// bytedance/seedance-2.5/reference-to-video — verified 2026-11-03 on fal.ai:
// image_urls ≤30, video_urls ≤10 and audio_urls ≤10 (each 1.8–30.2 s, combined
// ≤30.2 s per kind), ≤50 files; duration auto|4–30; resolution 480p/720p/1080p;
// aspect_ratio as 2.0; generate_audio (joint with the picture); seed.
// Kaizora offers 5–30 s; plans over 15 s (output or references) run on 2.5 only.
// 720p: "$0.4730 / sec", with video input "$0.2838 / sec". ByteDance states about
// 20% better prompt adherence than 2.0.
export const SEEDANCE_25_REFERENCE_TO_VIDEO: VideoModel = {
  id: "seedance-2-5-reference-to-video",
  provider: "fal",
  endpoint: "bytedance/seedance-2.5/reference-to-video",
  label: "Reference-driven video",
  maxImages: 30,
  maxVideos: 10,
  maxAudios: 10,
  maxTotalReferences: 50,
  durations: [5, 10, 15, 20, 25, 30],
  resolutions: ["480p", "720p", "1080p"],
  aspectRatios: ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"],
  supportsSeed: true,
  maxReferenceSeconds: 30.2,
  costUsdPerSecond720p: { withoutVideoReference: 0.473, withVideoReference: 0.2838 },
  verified: "fal.ai model page and API schema, 2026-11-03",
};

// alibaba/wan-3.0/reference-to-video — read 2026-11-07 on fal.ai:
// reference_image_urls ≤10, reference_video_urls ≤5 and reference_audio_urls ≤5
// (≤15 s combined per kind); duration 2–30; resolution 480p/720p/1080p;
// aspect_ratio adaptive/16:9/4:3/1:1/3:4/9:16; audio (bool); seed.
// "$0.05/s at 480p, $0.10/s at 720p, $0.20/s at 1080p"; input video seconds billed too.
export const WAN_3_REFERENCE_TO_VIDEO: VideoModel = {
  id: "wan-3-reference-to-video",
  provider: "fal",
  endpoint: "alibaba/wan-3.0/reference-to-video",
  label: "Reference-driven video (Budget)",
  maxImages: 10,
  maxVideos: 5,
  maxAudios: 5,
  maxTotalReferences: 20,
  durations: [5, 10, 15],
  resolutions: ["480p", "720p", "1080p"],
  aspectRatios: ["16:9", "4:3", "1:1", "3:4", "9:16"],
  supportsSeed: true,
  maxReferenceSeconds: 15,
  costUsdPerSecond720p: { withoutVideoReference: 0.1, withVideoReference: 0.1 },
  verified: "fal.ai model page (llms.txt), 2026-11-07",
  input: "wan",
  budgetOnly: true,
};

// minimax/h3-max/reference-to-video (Hailuo) — read 2026-11-07 on fal.ai:
// reference_image_urls / reference_video_urls / reference_audio_urls, ≤12 files,
// video and audio 2–15 s (≤15 s combined); duration 0.92–15; resolution
// 480P/768P/1080P; aspect_ratio adaptive/21:9/16:9/4:3/1:1/3:4/9:16; seed.
// "$0.05/s at 480p, $0.08/s at 768p, $0.16/s at 1080p" (4 square images included).
export const MINIMAX_H3_REFERENCE_TO_VIDEO: VideoModel = {
  id: "minimax-h3-reference-to-video",
  provider: "fal",
  endpoint: "minimax/h3-max/reference-to-video",
  label: "Reference-driven video (Budget)",
  maxImages: 12,
  maxVideos: 3,
  maxAudios: 3,
  maxTotalReferences: 12,
  durations: [5, 10, 15],
  resolutions: ["480p", "1080p"],
  aspectRatios: ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"],
  supportsSeed: true,
  maxReferenceSeconds: 15,
  costUsdPerSecond720p: { withoutVideoReference: 0.08, withVideoReference: 0.08 },
  verified: "fal.ai model page (llms.txt), 2026-11-07",
  input: "minimax",
  budgetOnly: true,
};

/** Best first: 2.5 for every video, 2.0 as the backup (orchestrationRules.ts); Budget adds MiniMax H3 and Wan 3.0 ahead of them. */
export const VIDEO_MODELS: readonly VideoModel[] = [SEEDANCE_25_REFERENCE_TO_VIDEO, SEEDANCE_REFERENCE_TO_VIDEO, WAN_3_REFERENCE_TO_VIDEO, MINIMAX_H3_REFERENCE_TO_VIDEO];

export type VideoRouteRequest = {
  imageCount: number;
  videoCount: number;
  audioCount?: number;
  aspectRatio: string;
  resolution: string;
  duration: number;
  /** Combined length of the video references, and of the audio references (seconds). */
  videoSeconds?: number;
  audioSeconds?: number;
  quality?: QualityTier;
};

/** Every video model that can honour the request, best first. */
export function routeVideoModels(req: VideoRouteRequest): { ok: true; models: readonly VideoModel[] } | { ok: false; reason: string } {
  if (req.imageCount + req.videoCount < 1) return { ok: false, reason: "At least one reference is required." };
  const models = VIDEO_MODELS.filter(
    (m) =>
      (!m.budgetOnly || req.quality === "budget") &&
      req.imageCount <= m.maxImages &&
      req.videoCount <= m.maxVideos &&
      (req.audioCount ?? 0) <= m.maxAudios &&
      req.imageCount + req.videoCount + (req.audioCount ?? 0) <= m.maxTotalReferences &&
      m.durations.includes(req.duration) &&
      m.resolutions.includes(req.resolution) &&
      m.aspectRatios.includes(req.aspectRatio) &&
      (req.videoSeconds ?? 0) <= m.maxReferenceSeconds + 0.5 &&
      (req.audioSeconds ?? 0) <= m.maxReferenceSeconds + 0.5,
  );
  // Budget starts on MiniMax H3 (fastest: 21 s vs 124 s for Wan in the 2026-11-07 test;
  // Charles: "faster one first"), then Wan 3.0 (both $0.05/s at 480p), then Seedance 2.0;
  // Standard starts on Seedance 2.0 (about 35% cheaper per second than 2.5);
  // a request only 2.5 can run (over 15 s) still runs on 2.5.
  return models.length
    ? { ok: true, models: cheapestFirst(models, [MINIMAX_H3_REFERENCE_TO_VIDEO, WAN_3_REFERENCE_TO_VIDEO, SEEDANCE_REFERENCE_TO_VIDEO], req.quality) }
    : { ok: false, reason: "No video model supports these references and output settings." };
}

/** The first choice for the request (see routeVideoModels for the full order). */
export function routeVideoModel(req: VideoRouteRequest): { ok: true; model: VideoModel } | { ok: false; reason: string } {
  const route = routeVideoModels(req);
  return route.ok ? { ok: true, model: route.models[0] } : route;
}

/** Provider cost estimate in USD, only where a per-second price is published (720p). */
export function estimateVideoCostUsd(model: VideoModel, resolution: string, seconds: number, hasVideoReference: boolean): number | null {
  if (resolution !== "720p") return null;
  const rate = hasVideoReference ? model.costUsdPerSecond720p.withVideoReference : model.costUsdPerSecond720p.withoutVideoReference;
  return Math.round(rate * seconds * 10000) / 10000;
}

// ── Audio ───────────────────────────────────────────────────

export type AudioModel = {
  id: string;
  provider: "fal";
  endpoint: string;
  label: string;
  editModes: readonly ("remix" | "lyrics")[];
  supportsSeed: boolean;
  costUsdPerSecond: number;
  verified: string;
};

// fal-ai/ace-step/audio-to-audio — verified 2026-10-27 on fal.ai:
// audio_url, edit_mode remix|lyrics, original_tags (required), original_lyrics,
// tags (required), lyrics ([inst] = instrumental), seed; output audio.url.
// "$0.0002 per second of generated audio".
export const ACE_STEP_AUDIO_TO_AUDIO: AudioModel = {
  id: "ace-step-audio-to-audio",
  provider: "fal",
  endpoint: "fal-ai/ace-step/audio-to-audio",
  label: "Audio remix",
  editModes: ["remix", "lyrics"],
  supportsSeed: true,
  costUsdPerSecond: 0.0002,
  verified: "fal.ai model page and API schema, 2026-10-27",
};

/**
 * ACE-Step edit mode: "lyrics" rewrites the words and keeps the music;
 * "remix" restyles the track (genre, instruments, mood…).
 */
export function aceStepEditMode(change: Record<string, string | undefined>): "remix" | "lyrics" {
  const styleChanges = ["genre", "instruments", "mood", "tempo"].some((k) => change[k]);
  return change.lyrics && !styleChanges ? "lyrics" : "remix";
}

// ── Stems ───────────────────────────────────────────────────

// fal-ai/demucs — verified 2026-10-28 on fal.ai: audio_url, model
// (htdemucs | htdemucs_6s | …), stems[], output_format mp3|wav; output one
// File per stem (vocals, drums, bass, other; guitar/piano in 6s).
// "$0.0007 per second". Max length/size not published.
export const DEMUCS_STEMS = {
  id: "demucs-stems",
  provider: "fal" as const,
  endpoint: "fal-ai/demucs",
  label: "Stem separation",
  costUsdPerSecond: 0.0007,
  verified: "fal.ai model page and API schema, 2026-10-28",
};
