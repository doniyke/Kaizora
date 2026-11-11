import { fal } from "@fal-ai/client";
import { logFalUsage } from "@/lib/ai/genUsage";
import { PermanentRemixError } from "@/lib/remix/pipeline";
import { ACE_STEP_AUDIO_TO_AUDIO } from "@/lib/remix/modelCatalog";
import { buildAceStepInput, type AudioSourceDna } from "@/lib/remix/audioPrompt";
import { directMusic } from "@/lib/remix/promptDirector";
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

/** Different per attempt, so an automatic retry is a genuinely new take. */
function seedFor(request: GenerationRequest): number {
  const base = `${request.userId}:${request.blueprint.instruction}:audio:${request.attempt}`;
  let hash = 0;
  for (let i = 0; i < base.length; i++) hash = (hash * 31 + base.charCodeAt(i)) | 0;
  return Math.abs(hash) % 2_147_483_647;
}

/** Audio remix of one source track on fal (ACE-Step audio-to-audio). */
export async function falAudioGenerator(request: GenerationRequest): Promise<GenerationResult> {
  if (request.blueprint.output.type !== "audio") {
    throw new PermanentRemixError("This blueprint is not an audio remix.");
  }
  const sources = request.references.filter((r) => r.media === "audio");
  if (sources.length !== 1) throw new PermanentRemixError("An audio remix needs exactly one source track.");
  const source = sources[0];

  const model = ACE_STEP_AUDIO_TO_AUDIO;
  // Precise style tags (and lyric sections) from the music director; the rules are added by buildAceStepInput.
  const direction = await directMusic(request.blueprint, source.dna);
  const input = buildAceStepInput(request.blueprint, source.dna as AudioSourceDna, direction);

  ensureConfigured();
  let data: { audio?: { url?: string } } | undefined;
  try {
    const res = await fal.subscribe(model.endpoint, {
      input: { audio_url: source.url, ...input, seed: seedFor(request) } as never,
      logs: false,
    });
    data = res.data as typeof data;
  } catch (error) {
    const kind = classifyProviderError(error);
    const message = error instanceof Error ? error.message : String(error);
    if (kind === "permanent") throw new PermanentRemixError(describeRejection(error, request.references, "audio model").message);
    throw new Error(`Audio model temporarily unavailable: ${message}`);
  }

  const url = data?.audio?.url;
  if (!url) throw new Error("The audio model returned no audio.");

  void logFalUsage(model.endpoint, {
    user_id: request.userId,
    feature: "remix_project_audio",
    duration_seconds: source.durationSeconds ?? undefined,
  });
  const seconds = source.durationSeconds ?? null;
  return {
    outputUrl: url,
    provider: model.provider,
    model: model.endpoint,
    costUsd: seconds ? Math.round(seconds * model.costUsdPerSecond * 10000) / 10000 : undefined,
  };
}
