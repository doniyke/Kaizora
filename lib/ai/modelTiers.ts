// The three tiers of Google model the app runs on.
//
// Code asks for a tier (AI_MODELS.pro), never a model. The Gemini and Vertex
// wrappers turn the tier into the model the admin chose at the moment of the
// call (lib/ai/modelSettings.ts), so changing a model takes one setting
// instead of an edit in every file that calls one.
//
// Pure — the node:test suite loads this file directly, and admin pages use it.

export type ModelTier = "pro" | "flash" | "lite";

/** What a call site passes as its model. Never reaches Google. */
export const AI_MODELS = {
  pro: "kaizora-pro",
  flash: "kaizora-flash",
  lite: "kaizora-lite",
} as const satisfies Record<ModelTier, string>;

/**
 * When the suggestions below were last checked against Google's model list.
 * Nothing detects new models: when Google releases one, update `suggested`,
 * add its price in modelPricing.ts and move this date.
 */
export const SUGGESTIONS_CHECKED = "26 Nov 2026";

export const MODEL_TIERS: Record<
  ModelTier,
  /** suggested: best first; the admin page offers each one (an admin can still type any model ID). */
  { label: string; use: string; defaultModel: string; suggested: readonly string[] }
> = {
  pro: {
    label: "Pro",
    use: "Decision Layer scoring, the Remix Studio (its agent, result checks, lip sync check and file reading), marketplace analysis, the brief agent and the marketplace agents.",
    defaultModel: "gemini-3.1-pro-preview",
    // Gemini 4 Neon (GA 2026-11-18): $3 / $15. Charles tested it on staging (2026-11-26): "Best combo is Neon
    // and Hydrogen". Gemini 4 Carbon is no longer offered: it failed its test call (timed out) and, once
    // running, "could not catch lip sync issues" in the Decision Layer. Its price stays in modelPricing.ts
    // for the calls already logged.
    // Gemini 4 Argon is offered too (Charles 2026-11-27: "You removed argon?"): the Remix Studio ran on it,
    // fixed in code, until it moved to this tier, so switching back to compare is one click.
    suggested: ["gemini-4-neon", "gemini-4-argon"],
  },
  flash: {
    label: "Flash",
    use: "Agency Library tagging and marketplace image checks.",
    defaultModel: "gemini-3-flash-preview",
    // Gemini 4 Hydrogen (GA 2026-11-12): Google's move-up from 3.8 Flash; Neon's pair on staging (2026-11-26).
    suggested: ["gemini-4-hydrogen"],
  },
  lite: {
    label: "Flash-Lite",
    use: "Upload moderation, chat and quick replies.",
    defaultModel: "gemini-3.1-flash-lite",
    // Still Google's newest Flash-Lite (no Gemini 4 Flash-Lite yet).
    suggested: ["gemini-3.5-flash-lite"],
  },
};

export const TIER_ORDER: ModelTier[] = ["pro", "flash", "lite"];

/** When a tier's model is down, the Gemini API wrapper retries on this one. */
export const FALLBACK_TIER: Record<ModelTier, ModelTier | null> = {
  pro: "lite",
  flash: null,
  lite: "pro",
};

export function modelSettingKey(tier: ModelTier): string {
  return `ai_model_${tier}`;
}

/** The tier a call site asked for, or null for a real model id (a customer's own, say). */
export function modelTierOf(model: string): ModelTier | null {
  const name = model.replace(/^models\//, "");
  return TIER_ORDER.find((tier) => AI_MODELS[tier] === name) ?? null;
}

/** The least a Pro call may be capped at: the model thinks ~1,500–3,900 tokens before it writes a word. */
export const PRO_MIN_OUTPUT_TOKENS = 8192;

/**
 * Room to think and then answer. Thinking counts against maxOutputTokens, so a cap written for an older model
 * (600 for a chat reply, 1,500 for a listing's suggestions) comes back empty on a thinking one: that is why
 * Create Asset's AI Analysis showed an empty panel (2026-11-30). Only Pro calls are raised; a cap only stops
 * runaway output, so nothing costs more than what is written. The prompt sets how long an answer is.
 */
export function roomToThink<C extends { maxOutputTokens?: number } | undefined>(model: string, config: C): C {
  if (modelTierOf(model) !== "pro" || !config?.maxOutputTokens || config.maxOutputTokens >= PRO_MIN_OUTPUT_TOKENS) return config;
  return { ...config, maxOutputTokens: PRO_MIN_OUTPUT_TOKENS };
}

/** A model id goes into a request URL, so only an id's own characters get through. */
export function isValidModelId(model: unknown): model is string {
  return typeof model === "string" && /^[a-z0-9][a-z0-9.-]{1,78}[a-z0-9]$/.test(model) && !modelTierOf(model);
}

/** The model a tier runs on: the admin's choice if there is a usable one, the default otherwise. */
export function activeModel(tier: ModelTier, saved: Partial<Record<ModelTier, string | null>>): string {
  const choice = saved[tier];
  return isValidModelId(choice) ? choice : MODEL_TIERS[tier].defaultModel;
}
