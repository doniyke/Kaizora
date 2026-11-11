// The model gateway: one call shape for every model the agency library uses.
//
// Gemini is the default — Flash for bulk work (classifying thousands of
// assets), Pro for decisions. An enterprise that connects its own frontier
// model gets the library's AI work routed through it instead, on its own key
// and under its own agreement with the provider. That is a common enterprise
// requirement: their content only goes to the model vendor they already
// approved.
//
// Every adapter returns plain text. Callers ask for JSON in the prompt and
// parse with extractJsonObject — a prompt instruction works on every model an
// enterprise might pick, where provider-specific JSON modes do not.

import { resolveModel } from "@/lib/ai/modelSettings";
import { AI_MODELS } from "@/lib/ai/modelTiers";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI, { AzureOpenAI } from "openai";
import type { Part } from "@google/generative-ai";
import { GoogleGenerativeAI } from "@/lib/ai/gemini";
import { getGoogleAiClient } from "@/lib/ai/googleClient";
import { logGeminiUsage } from "@/lib/ai/geminiUsage";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { decryptSecret } from "@/lib/agency/secrets";

export type ModelProvider =
  | "gemini"
  | "openai"
  | "anthropic"
  | "azure_openai"
  | "openai_compatible";

export const MODEL_PROVIDERS: Record<
  ModelProvider,
  { label: string; modelPlaceholder: string; needsBaseUrl: boolean }
> = {
  gemini: { label: "Google Gemini (your key)", modelPlaceholder: "gemini-4-argon", needsBaseUrl: false },
  openai: { label: "OpenAI", modelPlaceholder: "gpt-5", needsBaseUrl: false },
  anthropic: { label: "Anthropic Claude", modelPlaceholder: "claude-opus-5-5", needsBaseUrl: false },
  azure_openai: { label: "Azure OpenAI", modelPlaceholder: "your-deployment-name", needsBaseUrl: true },
  openai_compatible: { label: "OpenAI-compatible endpoint", modelPlaceholder: "model-id", needsBaseUrl: true },
};

export function isModelProvider(value: unknown): value is ModelProvider {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(MODEL_PROVIDERS, value);
}

/** The default route's models. Overridable per environment without a deploy of code. */
export const DEFAULT_GEMINI_MODELS = {
  fast: AI_MODELS.flash,
  deep: AI_MODELS.pro,
};

export interface MediaPart {
  mimeType: string;
  /** Raw base64, no data: prefix. */
  base64: string;
}

export interface GenerateRequest {
  prompt: string;
  system?: string;
  media?: MediaPart[];
  /** Usage-log label, e.g. "library_classify". */
  feature: string;
  /** Default route only: Flash for bulk work, Pro for decisions. */
  tier?: "fast" | "deep";
  userId?: string | null;
}

export interface GenerateResult {
  text: string;
  provider: ModelProvider;
  model: string;
}

export interface ModelConnection {
  provider: ModelProvider;
  model: string;
  baseUrl: string | null;
  apiKey: string;
}

/**
 * The connection is wrong (bad key, unknown model, no access) — retrying the
 * same call will fail the same way, so jobs stop instead of burning attempts.
 */
export class ModelConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelConfigurationError";
  }
}

/** The model declined the request. Not retryable with the same input. */
export class ModelRefusalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelRefusalError";
  }
}

const MAX_OUTPUT_TOKENS = 16000;
const REQUEST_TIMEOUT_MS = 180_000;

export async function loadModelConnection(ownerId: string): Promise<ModelConnection | null> {
  const { data, error } = await supabaseAdmin
    .from("enterprise_model_connections")
    .select("provider, model, base_url, api_key_encrypted, enabled")
    .eq("owner_id", ownerId)
    .maybeSingle();

  if (error || !data || !data.enabled || !isModelProvider(data.provider)) return null;

  return {
    provider: data.provider,
    model: data.model,
    baseUrl: data.base_url,
    apiKey: decryptSecret(data.api_key_encrypted),
  };
}

/** Which model a call will actually use — recorded next to every result. */
export async function describeRoute(connection: ModelConnection | null, tier: "fast" | "deep" = "fast"): Promise<string> {
  if (!connection) return resolveModel(DEFAULT_GEMINI_MODELS[tier]);
  return `${connection.provider}:${connection.model}`;
}

export async function generateText(
  request: GenerateRequest,
  connection: ModelConnection | null = null,
): Promise<GenerateResult> {
  if (!connection) {
    const model = DEFAULT_GEMINI_MODELS[request.tier ?? "fast"];
    return generateWithGemini(getGoogleAiClient(), model, request, "gemini");
  }

  switch (connection.provider) {
    case "gemini":
      return generateWithGemini(
        new GoogleGenerativeAI(connection.apiKey),
        connection.model,
        request,
        "gemini",
      );
    case "anthropic":
      return generateWithAnthropic(connection, request);
    case "openai":
    case "azure_openai":
    case "openai_compatible":
      return generateWithOpenAi(connection, request);
  }
}

// ── Gemini ──────────────────────────────────────────────────────────────────

async function generateWithGemini(
  client: ReturnType<typeof getGoogleAiClient>,
  model: string,
  request: GenerateRequest,
  provider: ModelProvider,
): Promise<GenerateResult> {
  const generativeModel = client.getGenerativeModel({ model }, { timeout: REQUEST_TIMEOUT_MS });

  // The system text rides in the prompt: the Vertex wrapper and the Gemini
  // SDK both take it that way, where systemInstruction support differs.
  const text = request.system ? `${request.system}\n\n${request.prompt}` : request.prompt;
  const parts: Part[] = [
    ...(request.media ?? []).map((part) => ({
      inlineData: { mimeType: part.mimeType, data: part.base64 },
    })),
    { text },
  ];

  try {
    const result = await generativeModel.generateContent({
      contents: [{ role: "user", parts }],
      generationConfig: { temperature: 0.2, responseMimeType: "application/json" },
    });
    void logGeminiUsage(result, { feature: request.feature, model, userId: request.userId });
    const used = (result as { __modelUsed?: string }).__modelUsed ?? (await resolveModel(model));
    return { text: result.response.text(), provider, model: used };
  } catch (error) {
    const status = Number((error as { status?: number })?.status);
    if (status === 400 || status === 401 || status === 403 || status === 404) {
      throw new ModelConfigurationError(
        `Gemini rejected the request (${status}): ${(error as Error).message}`,
      );
    }
    throw error;
  }
}

// ── Anthropic ───────────────────────────────────────────────────────────────

const ANTHROPIC_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

async function generateWithAnthropic(
  connection: ModelConnection,
  request: GenerateRequest,
): Promise<GenerateResult> {
  const client = new Anthropic({
    apiKey: connection.apiKey,
    maxRetries: 2,
    timeout: REQUEST_TIMEOUT_MS,
  });

  const media = request.media ?? [];
  const documents = media.filter((part) => part.mimeType === "application/pdf");
  const images = media.filter((part) => ANTHROPIC_IMAGE_TYPES.has(part.mimeType));
  const dropped = media.length - documents.length - images.length;

  const content: Anthropic.ContentBlockParam[] = [
    // PDFs go before the text that refers to them.
    ...documents.map(
      (part): Anthropic.ContentBlockParam => ({
        type: "document",
        source: { type: "base64", media_type: "application/pdf", data: part.base64 },
      }),
    ),
    ...images.map(
      (part): Anthropic.ContentBlockParam => ({
        type: "image",
        source: {
          type: "base64",
          media_type: part.mimeType as "image/jpeg" | "image/png" | "image/gif" | "image/webp",
          data: part.base64,
        },
      }),
    ),
    { type: "text", text: withDroppedMediaNote(request.prompt, dropped) },
  ];

  try {
    const response = await client.messages.create({
      model: connection.model,
      max_tokens: MAX_OUTPUT_TOKENS,
      ...(request.system ? { system: request.system } : {}),
      messages: [{ role: "user", content }],
    });

    if (response.stop_reason === "refusal") {
      throw new ModelRefusalError(
        `The model declined this asset${response.stop_details?.category ? ` (${response.stop_details.category})` : ""}.`,
      );
    }

    const text = response.content
      .map((block) => (block.type === "text" ? block.text : ""))
      .join("");
    return { text, provider: "anthropic", model: connection.model };
  } catch (error) {
    if (
      error instanceof Anthropic.AuthenticationError ||
      error instanceof Anthropic.PermissionDeniedError ||
      error instanceof Anthropic.NotFoundError ||
      error instanceof Anthropic.BadRequestError
    ) {
      throw new ModelConfigurationError(`Anthropic rejected the request (${error.status}): ${error.message}`);
    }
    throw error;
  }
}

// ── OpenAI, Azure OpenAI, OpenAI-compatible ─────────────────────────────────

const OPENAI_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

function openAiClient(connection: ModelConnection): OpenAI {
  if (connection.provider === "azure_openai") {
    if (!connection.baseUrl) throw new ModelConfigurationError("Azure OpenAI needs the resource endpoint URL.");
    return new AzureOpenAI({
      apiKey: connection.apiKey,
      endpoint: connection.baseUrl,
      deployment: connection.model,
      apiVersion: process.env.AZURE_OPENAI_API_VERSION || "2024-10-21",
      maxRetries: 2,
      timeout: REQUEST_TIMEOUT_MS,
    });
  }
  if (connection.provider === "openai_compatible" && !connection.baseUrl) {
    throw new ModelConfigurationError("An OpenAI-compatible endpoint needs its base URL.");
  }
  return new OpenAI({
    apiKey: connection.apiKey,
    baseURL: connection.provider === "openai_compatible" ? connection.baseUrl! : undefined,
    maxRetries: 2,
    timeout: REQUEST_TIMEOUT_MS,
  });
}

async function generateWithOpenAi(
  connection: ModelConnection,
  request: GenerateRequest,
): Promise<GenerateResult> {
  const client = openAiClient(connection);
  const compatible = connection.provider === "openai_compatible";

  const media = request.media ?? [];
  const images = media.filter((part) => OPENAI_IMAGE_TYPES.has(part.mimeType));
  // PDFs as file parts are an OpenAI/Azure feature; generic gateways rarely take them.
  const pdfs = compatible ? [] : media.filter((part) => part.mimeType === "application/pdf");
  const dropped = media.length - images.length - pdfs.length;

  const userContent: OpenAI.Chat.Completions.ChatCompletionContentPart[] = [
    ...pdfs.map(
      (part, index): OpenAI.Chat.Completions.ChatCompletionContentPart => ({
        type: "file",
        file: { filename: `attachment-${index + 1}.pdf`, file_data: `data:application/pdf;base64,${part.base64}` },
      }),
    ),
    ...images.map(
      (part): OpenAI.Chat.Completions.ChatCompletionContentPart => ({
        type: "image_url",
        image_url: { url: `data:${part.mimeType};base64,${part.base64}` },
      }),
    ),
    { type: "text", text: withDroppedMediaNote(request.prompt, dropped) },
  ];

  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    ...(request.system ? [{ role: "system" as const, content: request.system }] : []),
    { role: "user", content: userContent },
  ];

  try {
    const completion = await client.chat.completions.create(
      compatible
        ? { model: connection.model, messages, max_tokens: MAX_OUTPUT_TOKENS, temperature: 0.2 }
        : {
            model: connection.model,
            messages,
            // Reasoning models reject max_tokens and a custom temperature.
            max_completion_tokens: MAX_OUTPUT_TOKENS,
            response_format: { type: "json_object" },
          },
    );

    const choice = completion.choices[0];
    if (choice?.message?.refusal) {
      throw new ModelRefusalError(`The model declined this asset: ${choice.message.refusal}`);
    }
    return {
      text: choice?.message?.content ?? "",
      provider: connection.provider,
      model: connection.model,
    };
  } catch (error) {
    if (
      error instanceof OpenAI.AuthenticationError ||
      error instanceof OpenAI.PermissionDeniedError ||
      error instanceof OpenAI.NotFoundError ||
      error instanceof OpenAI.BadRequestError
    ) {
      throw new ModelConfigurationError(`${MODEL_PROVIDERS[connection.provider].label} rejected the request (${error.status}): ${error.message}`);
    }
    throw error;
  }
}

function withDroppedMediaNote(prompt: string, dropped: number): string {
  if (dropped <= 0) return prompt;
  return `${prompt}\n\nNote: ${dropped} attached media file(s) could not be sent to this model (unsupported type). Work from the file name, folder and technical facts for those.`;
}

/** A tiny real call, so a bad key or model id is caught when it is saved, not on asset 40,000. */
export async function testModelConnection(connection: ModelConnection): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const result = await generateText(
      {
        prompt: 'Reply with exactly this JSON and nothing else: {"ok": true}',
        feature: "byo_model_test",
      },
      connection,
    );
    if (!result.text.trim()) return { ok: false, error: "The model returned an empty reply." };
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
