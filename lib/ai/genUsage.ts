// Cost tracking for Fal.ai + Replicate generation calls.
// Logs to ai_usage_logs so the admin AI Costs page surfaces per-model spend.
import { supabaseAdmin } from "@/lib/supabaseServer";

// ─── Price map ───────────────────────────────────────────────────────────────
// Unit options:
//   "image"          → cost per image generated
//   "megapixel"      → cost per output megapixel
//   "second"         → cost per second of video/audio output
//   "compute_second" → cost per compute second (~runtime)
//   "run"            → cost per run (single shot)
//   "pixel_million"  → cost per million output pixels
//   "kilo_character" → cost per 1,000 input characters (text to speech)
export interface ModelPrice {
  provider: "fal" | "replicate" | "gemini";
  unit:
    | "image"
    | "megapixel"
    | "second"
    | "compute_second"
    | "run"
    | "pixel_million"
    | "kilo_character";
  amount_usd: number;
  label?: string;
}

export const MODEL_PRICES: Record<string, ModelPrice> = {
  // ── Fal.ai ─────────────────────────────────────────────────────────────────
  "fal-ai/flux/dev": { provider: "fal", unit: "megapixel", amount_usd: 0.025, label: "Flux Dev" },
  "fal-ai/flux-pro/v1.1": { provider: "fal", unit: "image", amount_usd: 0.05, label: "Flux 1.1 Pro" },
  "fal-ai/flux-pro/v1.1-ultra": { provider: "fal", unit: "image", amount_usd: 0.06, label: "Flux 1.1 Pro Ultra" },
  "fal-ai/ideogram/v2/turbo": { provider: "fal", unit: "image", amount_usd: 0.05, label: "Ideogram v2 Turbo" },
  // fal.ai: $0.15 per image (same as the edit endpoint); also Remix "New character".
  "fal-ai/nano-banana-pro": { provider: "fal", unit: "image", amount_usd: 0.15, label: "Nano Banana Pro" },
  // Verified on fal.ai 2026-10-27: $0.15 per image; 4K is billed at double (logged as 2 units).
  "fal-ai/nano-banana-pro/edit": { provider: "fal", unit: "image", amount_usd: 0.15, label: "Nano Banana Pro Edit (Remix projects)" },
  // Billed per token; fal measured $0.0593 for a 2K image (2026-11-03). Logged at that typical rate.
  "google/nano-banana-2.1/edit": { provider: "fal", unit: "image", amount_usd: 0.0593, label: "Nano Banana 2.1 Edit (Remix projects, backup)" },
  "fal-ai/kling-video/v2.1/pro/image-to-video": { provider: "fal", unit: "second", amount_usd: 0.07, label: "Kling v2.5 Turbo Pro" },
  "fal-ai/minimax/hailuo-02/standard/image-to-video": { provider: "fal", unit: "second", amount_usd: 0.045, label: "MiniMax Hailuo-02 Standard" },
  "fal-ai/wan-i2v": { provider: "fal", unit: "second", amount_usd: 0.05, label: "Wan 2.1 i2v" },
  "bytedance/seedance-2.0/image-to-video": { provider: "fal", unit: "second", amount_usd: 0.3024, label: "SeedDance 2.0" },
  // Verified on fal.ai 2026-10-27: 720p "$0.3024 / sec" ($0.1814 with a video reference; other resolutions priced per token).
  // Verified on fal.ai 2026-10-27: "$0.0002 per second of generated audio".
  "fal-ai/ace-step/audio-to-audio": { provider: "fal", unit: "second", amount_usd: 0.0002, label: "ACE-Step Audio Remix (Remix projects)" },
  "bytedance/seedance-2.0/reference-to-video": { provider: "fal", unit: "second", amount_usd: 0.3024, label: "SeedDance 2.0 Reference (Remix projects, backup)" },
  // Verified on fal.ai 2026-11-03: 720p "$0.4730 / sec" ($0.2838 with a video reference).
  // Verified 2026-11-05: $0.094/s at 720p, billed on input + output (logged as 2× the output length).
  "kling/v4/video-to-video/edit": { provider: "fal", unit: "second", amount_usd: 0.094, label: "Kling 4.0 Video Edit (Remix projects; logged at the run's own rate)" },
  // "$0.1 for 720p and $0.15 for 1080p per second of output video" (2026-11-14).
  "fal-ai/wan/v2.7/edit-video": { provider: "fal", unit: "second", amount_usd: 0.1, label: "Wan 2.7 Video Edit (Remix Budget, 720p)" },
  // "$0.10 per second" (input video seconds billed too).
  "fal-ai/wan/v2.7/reference-to-video": { provider: "fal", unit: "second", amount_usd: 0.1, label: "Wan 2.7 Reference to Video (Remix Budget, 720p)" },
  "kling/v4/reference-to-video": { provider: "fal", unit: "second", amount_usd: 0.157, label: "Kling 4.0 Reference to Video (Remix people, 720p; 1080p $0.235)" },
  "fal-ai/kling-video/ai-avatar/v2/pro": { provider: "fal", unit: "second", amount_usd: 0.115, label: "Kling AI Avatar v2 Pro (Remix talking video, lip-sync)" },
  "bytedance/seedance-2.5/reference-to-video": { provider: "fal", unit: "second", amount_usd: 0.473, label: "SeedDance 2.5 Reference (Remix projects)" },
  // Remix Budget (always 480p), read on fal.ai 2026-11-07: $0.05/s at 480p for both.
  "minimax/h3-max/reference-to-video": { provider: "fal", unit: "second", amount_usd: 0.05, label: "MiniMax H3 Reference (Remix Budget, 480p)" },
  "alibaba/wan-3.0/reference-to-video": { provider: "fal", unit: "second", amount_usd: 0.05, label: "Wan 3.0 Reference (Remix Budget, 480p)" },
  // Remix with no elements (Charles 2026-11-23): each family's text-only endpoint, logged at its reference
  // rate (fal prices a family's text and reference versions alike; re-check on fal when updating).
  "google/nano-banana-2.1": { provider: "fal", unit: "image", amount_usd: 0.0593, label: "Nano Banana 2.1 (Remix, no elements)" },
  "bytedance/seedance-2.5/us/text-to-video": { provider: "fal", unit: "second", amount_usd: 0.473, label: "SeedDance 2.5 Text to Video (Remix, no elements)" },
  "bytedance/seedance-2.0/us/text-to-video": { provider: "fal", unit: "second", amount_usd: 0.3024, label: "SeedDance 2.0 Text to Video (Remix, no elements, backup)" },
  "kling/v4/text-to-video": { provider: "fal", unit: "second", amount_usd: 0.157, label: "Kling 4.0 Text to Video (Remix, no elements, 720p)" },
  "fal-ai/wan/v2.7/text-to-video": { provider: "fal", unit: "second", amount_usd: 0.1, label: "Wan 2.7 Text to Video (Remix Budget, no elements)" },
  "alibaba/wan-3.0/text-to-video": { provider: "fal", unit: "second", amount_usd: 0.05, label: "Wan 3.0 Text to Video (Remix Budget, no elements, 480p)" },
  "minimax/h3-max/text-to-video": { provider: "fal", unit: "second", amount_usd: 0.05, label: "MiniMax H3 Text to Video (Remix Budget, no elements, 480p)" },
  // A clip continued from the previous clip's end (Charles 2026-12-04), read on fal.ai 2026-12-05.
  // Wan 2.7: "$0.10 per second for 720p", 1080p $0.15; logged with the clip sent (its seconds may be billed too).
  "fal-ai/wan/v2.7/image-to-video": { provider: "fal", unit: "second", amount_usd: 0.1, label: "Wan 2.7 Image to Video (Remix Budget, continue a clip, 720p)" },
  // "$0.05 480p, $0.10 720p, or $0.20 1080p" per second.
  "alibaba/wan-3.0/image-to-video": { provider: "fal", unit: "second", amount_usd: 0.05, label: "Wan 3.0 Image to Video (Remix Budget, continue a clip, 480p)" },
  // From 2026-11-16: $0.05 at 480p, $0.08 at 768p, $0.16 at 1080p per second.
  "minimax/h3-max/image-to-video": { provider: "fal", unit: "second", amount_usd: 0.05, label: "MiniMax H3 Image to Video (Remix Budget, continue a clip, 480p)" },
  // "$0.4730 per second" at 720p; input images are not billed.
  "bytedance/seedance-2.5/image-to-video": { provider: "fal", unit: "second", amount_usd: 0.473, label: "SeedDance 2.5 Image to Video (Remix, continue a clip)" },
  "fal-ai/minimax-music": { provider: "fal", unit: "run", amount_usd: 0.035, label: "MiniMax Music" },
  "fal-ai/stable-audio": { provider: "fal", unit: "compute_second", amount_usd: 0.000575, label: "Stable Audio (fal)" },
  "fal-ai/demucs": { provider: "fal", unit: "second", amount_usd: 0.0007, label: "Demucs" },

  // ── Replicate ──────────────────────────────────────────────────────────────
  "meta/musicgen": { provider: "replicate", unit: "run", amount_usd: 0.051, label: "MusicGen" },
  "suno-ai/bark": { provider: "replicate", unit: "run", amount_usd: 0.015, label: "Bark" },
  "sakemin/musicgen-remixer": { provider: "replicate", unit: "run", amount_usd: 0.53, label: "MusicGen Remixer" },
  "sakemin/musicgen-chord": { provider: "replicate", unit: "run", amount_usd: 0.32, label: "MusicGen Chord" },
  "resemble-ai/resemble-enhance": { provider: "replicate", unit: "run", amount_usd: 0.007, label: "Resemble Enhance" },
  "sakemin/audiosr-long-audio": { provider: "replicate", unit: "run", amount_usd: 0.10, label: "AudioSR" },
  "lucataco/ace-step": { provider: "replicate", unit: "run", amount_usd: 0.036, label: "ACE-Step" },
  "bytedance/flux-pulid": { provider: "replicate", unit: "run", amount_usd: 0.019, label: "Flux PULID" },
  "stability-ai/sdxl": { provider: "replicate", unit: "run", amount_usd: 0.0052, label: "SDXL" },
  "stability-ai/stable-audio": { provider: "replicate", unit: "run", amount_usd: 0.05, label: "Stable Audio" },
  "nightmareai/real-esrgan": { provider: "replicate", unit: "image", amount_usd: 0.002, label: "Real-ESRGAN" },
  "luma/modify-video": { provider: "replicate", unit: "pixel_million", amount_usd: 0.019, label: "Luma Modify Video" },
  "cjwbw/demucs": { provider: "replicate", unit: "run", amount_usd: 0.02, label: "Demucs (Replicate)" },
  // Logged from 2026-11-16 (they ran without a usage row). Prices from replicate.com that day.
  "cwalo/all-in-one-music-structure-analysis": { provider: "replicate", unit: "run", amount_usd: 0.13, label: "Music structure analysis (audio analysis)" },
  "mtg/effnet-discogs": { provider: "replicate", unit: "run", amount_usd: 0.00019, label: "Genre tags, Essentia (audio analysis)" },
  "salesforce/blip": { provider: "replicate", unit: "run", amount_usd: 0.00022, label: "BLIP image caption" },
  "microsoft/florence-2-large": { provider: "replicate", unit: "run", amount_usd: 0.001, label: "Florence-2 image caption (estimate: no longer listed)" },
  // Remix upscalers (verified on fal.ai 2026-10-30). Their prices depend on resolution, model and length,
  // so the caller passes the run's USD cost as units (see lib/remix/upscaleRules.ts upscaleCostUsd).
  "fal-ai/bytedance-upscaler/upscale/video": { provider: "fal", unit: "image", amount_usd: 1, label: "ByteDance Video Upscaler (Remix; units = USD)" },
  "topaz/upscale/video/generative": { provider: "fal", unit: "image", amount_usd: 1, label: "Topaz Starlight video upscale (Remix; units = USD)" },
  "topaz/upscale/image/precision": { provider: "fal", unit: "image", amount_usd: 1, label: "Topaz image upscale (Remix; units = USD)" },
  // Remix audio and caption tools — prices as published on each fal model page, 2026-11-03.
  // Whisper's page states "$0 per compute second": logged at that rate (runs are still counted).
  "fal-ai/whisper": { provider: "fal", unit: "compute_second", amount_usd: 0, label: "Whisper captions (Remix)" },
  // "$0.1 per minute" of audio.
  "fal-ai/elevenlabs/audio-isolation": { provider: "fal", unit: "second", amount_usd: 0.1 / 60, label: "ElevenLabs voice isolation (Remix)" },
  // "$0.05 per 30s of output audio" (one reranking candidate, the default Kaizora uses).
  "fal-ai/sam-audio/separate": { provider: "fal", unit: "second", amount_usd: 0.05 / 30, label: "SAM Audio sound separation (Remix)" },
  // "$0.6 per minute", rounded up to the whole minute: callers pass whole minutes in seconds.
  "fal-ai/elevenlabs/dubbing": { provider: "fal", unit: "second", amount_usd: 0.6 / 60, label: "ElevenLabs dubbing (Remix)" },
  // "$0.10 per 1,000 characters".
  "fal-ai/elevenlabs/tts/eleven-v3": { provider: "fal", unit: "kilo_character", amount_usd: 0.1, label: "ElevenLabs v3 narration (Remix)" },
  "fal-ai/sync-lipsync/v2/pro": { provider: "fal", unit: "second", amount_usd: 0.0834, label: "Sync Lipsync 2.0 Pro (Remix lip sync fix)" },
};

interface UsageMeta {
  /** number of images, seconds of output, runs, megapixels, compute_seconds, millions of pixels, or thousands of characters — depending on the model's billing unit */
  units?: number;
  duration_seconds?: number;
  width?: number;
  height?: number;
  user_id?: string | null;
  /** The run's own cost in USD, when the caller knows it better than the table (a resolution-dependent rate). */
  cost_usd?: number;
}

/**
 * Estimate cost for a generation call using the model's price unit.
 */
function estimateCost(modelId: string, meta: UsageMeta = {}): number {
  if (meta.cost_usd != null && Number.isFinite(meta.cost_usd)) return meta.cost_usd;
  const price = MODEL_PRICES[modelId];
  if (!price) return 0;

  let units = meta.units ?? 1;

  switch (price.unit) {
    case "image":
      units = meta.units ?? 1;
      break;
    case "megapixel": {
      const w = meta.width || 1024;
      const h = meta.height || 1024;
      units = Math.max(1, Math.ceil((w * h) / 1_000_000));
      break;
    }
    case "second":
      units = meta.duration_seconds ?? meta.units ?? 5;
      break;
    case "compute_second":
      units = meta.duration_seconds ?? meta.units ?? 5;
      break;
    case "pixel_million": {
      const w = meta.width || 1024;
      const h = meta.height || 1024;
      const dur = meta.duration_seconds ?? 5;
      units = (w * h * dur) / 1_000_000;
      break;
    }
    case "run":
      units = 1;
      break;
    case "kilo_character":
      units = meta.units ?? 0;
      break;
  }

  return units * price.amount_usd;
}

/** Log a Fal.ai usage row. Fire-and-forget. */
export async function logFalUsage(
  modelId: string,
  meta: UsageMeta & { feature?: string } = {},
): Promise<void> {
  try {
    const price = MODEL_PRICES[modelId];
    // A model with no price is still logged (at $0, and said so) so it shows on AI Costs instead of
    // disappearing: before 2026-11-16 four Replicate models ran without any usage row.
    if (!price) console.warn(`[falUsage] no price for ${modelId}: logged at $0; add it to MODEL_PRICES`);
    const cost_usd = price ? estimateCost(modelId, meta) : 0;
    await supabaseAdmin.from("ai_usage_logs").insert({
      user_id: meta.user_id || null,
      feature: meta.feature || "generation",
      model: modelId,
      input_tokens: 0,
      output_tokens: 0,
      total_tokens: 0,
      cost_usd,
    });
  } catch (err) {
    console.error("[falUsage] log failed", err);
  }
}

/** Log a Replicate usage row. Fire-and-forget. */
export async function logReplicateUsage(
  modelId: string,
  meta: UsageMeta & { feature?: string } = {},
): Promise<void> {
  try {
    const price = MODEL_PRICES[modelId];
    // A model with no price is still logged (at $0, and said so) so it shows on AI Costs instead of
    // disappearing: before 2026-11-16 four Replicate models ran without any usage row.
    if (!price) console.warn(`[replicateUsage] no price for ${modelId}: logged at $0; add it to MODEL_PRICES`);
    const cost_usd = price ? estimateCost(modelId, meta) : 0;
    await supabaseAdmin.from("ai_usage_logs").insert({
      user_id: meta.user_id || null,
      feature: meta.feature || "generation",
      model: modelId,
      input_tokens: 0,
      output_tokens: 0,
      total_tokens: 0,
      cost_usd,
    });
  } catch (err) {
    console.error("[replicateUsage] log failed", err);
  }
}
