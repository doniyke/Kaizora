// Image generation for remix projects. When the provider key is missing no
// generator is configured, and jobs fail honestly (and are refunded) instead
// of pretending to produce a result.

import type { ContinuationSources } from "@/lib/remix/continuationRules";
import type { Blueprint } from "@/lib/remix/blueprintRules";
import type { CorrectionStrategy } from "@/lib/remix/pipeline";
import type { FalRunHooks } from "@/lib/remix/falRun";
import { falImageGenerator } from "@/lib/remix/falImageGenerator";
import { falVideoGenerator } from "@/lib/remix/falVideoGenerator";
import { falAudioGenerator } from "@/lib/remix/falAudioGenerator";

export type GenerationReference = {
  id: string;
  role: string;
  position: number;
  /** "image", "video" or "audio". */
  media: string;
  /** Length of a video/audio reference in seconds, when known. */
  durationSeconds?: number | null;
  /** A URL the provider can fetch (public or short-lived signed). */
  url: string;
  dna: unknown;
};

export type GenerationRequest = {
  userId: string;
  blueprint: Blueprint;
  references: GenerationReference[];
  attempt: number;
  strategy: CorrectionStrategy | null;
  /** The earlier clip this video continues from (a URL of its file): the new clip starts from its end. */
  continueFromUrl?: string | null;
  /** Set by the generator from continueFromUrl: the earlier clip's last frame and last seconds (continuationRules.ts). */
  continuation?: ContinuationSources | null;
  /** Saves each paid provider request, and hands back the ones a crashed run already paid for (falRun.ts). */
  fal?: FalRunHooks;
};

export type GenerationResult = {
  outputUrl: string;
  provider: string;
  /** The model that made the output. */
  model: string;
  costUsd?: number;
  /** Models tried first that failed (outage or their own input limits), in order. */
  fallbackFrom?: string[];
  /** What made it: the model, the references it was given as its pictures, and a note for the creator. */
  made?: { model: string; pictureIds: string[]; note?: string | null };
};

export type ImageGenerator = (request: GenerationRequest) => Promise<GenerationResult>;

/** The configured image generator, or null when none is available yet. */
export function getImageGenerator(): ImageGenerator | null {
  return process.env.FAL_AI_KEY ? falImageGenerator : null;
}

/** The generator for a blueprint output type, or null when none is configured. */
export function getGenerator(outputType: "image" | "video" | "audio"): ImageGenerator | null {
  if (!process.env.FAL_AI_KEY) return null;
  if (outputType === "audio") return falAudioGenerator;
  return outputType === "video" ? falVideoGenerator : falImageGenerator;
}
