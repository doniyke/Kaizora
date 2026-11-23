import { fal } from "@fal-ai/client";
import { FalLostContactError, falRun } from "@/lib/remix/falRun";
import { logFalUsage } from "@/lib/ai/genUsage";
import { PermanentRemixError } from "@/lib/remix/pipeline";
import { buildRemixPrompt, type PromptStrategy } from "@/lib/remix/promptBuilder";
import { directPrompt } from "@/lib/remix/promptDirector";
import { routeImageModels, routeTextImageModels, type ImageModel } from "@/lib/remix/modelCatalog";
import { runWithFallback } from "@/lib/remix/orchestrationRules";
import { classifyProviderError } from "@/lib/remix/providerErrors";
import { describeRejection } from "@/lib/remix/failureRules";
import type { GenerationRequest, GenerationResult } from "@/lib/remix/generation";

let configured = false;
function ensureConfigured() {
  if (!configured) {
    fal.config({ credentials: process.env.FAL_AI_KEY! });
    configured = true;
  }
}

/** Stable per job + attempt so a retried attempt is reproducible, a correction is not. */
function seedFor(request: GenerationRequest): number {
  const base = `${request.userId}:${request.blueprint.instruction}:${request.attempt}`;
  let hash = 0;
  for (let i = 0; i < base.length; i++) hash = (hash * 31 + base.charCodeAt(i)) | 0;
  return Math.abs(hash) % 2_147_483_647;
}

/**
 * Multi-reference image generation on fal. Nano Banana Pro first; Nano Banana
 * 2.1 takes over when Pro is down or refuses an input for its own limits
 * (never after a content refusal). Errors left after the route are classified:
 * bad input / refused content is permanent (job refunded), rate limits and
 * outages are transient (job retried).
 */
export async function falImageGenerator(request: GenerationRequest): Promise<GenerationResult> {
  const { output } = request.blueprint;
  if (output.type !== "image") throw new PermanentRemixError("This blueprint is not an image remix.");
  // Only pictures go to the image model: a video in the project is left out (blueprintRules says so).
  const pictures = request.references.filter((r) => r.media === "image");
  // No elements at all (Charles 2026-11-23): the picture is made from the words, on the same models' text endpoints.
  const fromWords = request.references.length === 0;
  if (pictures.length === 0 && !fromWords) throw new PermanentRemixError("A picture is made from images, and this plan has none. Add an image, or switch the type to Video.");
  const route = fromWords
    ? routeTextImageModels({ aspectRatio: output.aspectRatio, resolution: output.resolution, quality: output.quality })
    : routeImageModels({
        referenceCount: pictures.length,
        aspectRatio: output.aspectRatio,
        resolution: output.resolution,
        quality: output.quality,
      });
  if (!route.ok) throw new PermanentRemixError(route.reason);

  const references = [...pictures].sort((a, b) => a.position - b.position);
  const promptRefs = references.map((r) => ({ role: r.role, position: r.position, dna: r.dna as never }));
  // An art director's brief leads the prompt; the rules are always appended whole.
  const direction = await directPrompt(request.blueprint, promptRefs, "image");
  const prompt = buildRemixPrompt(request.blueprint, promptRefs, request.strategy as PromptStrategy, "image", direction);

  ensureConfigured();
  const callModel = async (model: ImageModel): Promise<string> => {
    // Submitted once and followed by its id: a lost connection never pays for a second picture (falRun.ts).
    const data = await falRun<{ images?: Array<{ url?: string }> }>(
      model.endpoint,
      {
        prompt,
        ...(fromWords ? {} : { image_urls: references.map((r) => r.url) }),
        num_images: 1,
        aspect_ratio: output.aspectRatio,
        resolution: output.resolution,
        output_format: "png",
        ...(model.supportsSeed ? { seed: seedFor(request) } : {}),
      },
      `${request.attempt}:image:${model.endpoint}`,
      request.fal,
    );
    const url = data?.images?.[0]?.url;
    // An empty answer is the provider's fault, so the next model may try.
    if (!url) throw Object.assign(new Error(`${model.endpoint} returned no image.`), { status: 502 });
    return url;
  };

  let run: Awaited<ReturnType<typeof runWithFallback<ImageModel, string>>>;
  try {
    run = await runWithFallback(route.models, callModel);
  } catch (error) {
    // Still running at fal: the job is retried and picks up the same request.
    if (error instanceof FalLostContactError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    if (classifyProviderError(error) === "permanent") {
      throw new PermanentRemixError(describeRejection(error, request.references, "image model").message);
    }
    throw new Error(`Image model temporarily unavailable: ${message}`);
  }

  void logFalUsage(run.model.endpoint, {
    user_id: request.userId,
    feature: "remix_project_generation",
    // fal bills Pro's 4K at double the standard rate.
    units: output.resolution === "4K" ? 2 : 1,
  });
  return {
    outputUrl: run.result,
    provider: run.model.provider,
    model: run.model.endpoint,
    costUsd: run.model.costUsdByResolution[output.resolution] ?? undefined,
    ...(run.fallbackFrom.length ? { fallbackFrom: run.fallbackFrom } : {}),
  };
}
