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
export const SUGGESTIONS_CHECKED = "Nov 2026";

export const MODEL_TIERS: Record<
  ModelTier,
  { label: string; use: string; defaultModel: string; suggested: string }
> = {
  pro: {
    label: "Pro",
    use: "Decision Layer scoring, marketplace analysis, the brief agent and the marketplace agents.",
    defaultModel: "gemini-3.1-pro-preview",
    suggested: "gemini-4-argon",
  },
  flash: {
    label: "Flash",
    use: "Agency Library tagging and marketplace image checks.",
    defaultModel: "gemini-3-flash-preview",
    suggested: "gemini-3.8-flash",
  },
  lite: {
    label: "Flash-Lite",
    use: "Upload moderation, chat and quick replies.",
    defaultModel: "gemini-3.1-flash-lite",
    suggested: "gemini-3.5-flash-lite",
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

/** A model id goes into a request URL, so only an id's own characters get through. */
export function isValidModelId(model: unknown): model is string {
  return typeof model === "string" && /^[a-z0-9][a-z0-9.-]{1,78}[a-z0-9]$/.test(model) && !modelTierOf(model);
}

/** The model a tier runs on: the admin's choice if there is a usable one, the default otherwise. */
export function activeModel(tier: ModelTier, saved: Partial<Record<ModelTier, string | null>>): string {
  const choice = saved[tier];
  return isValidModelId(choice) ? choice : MODEL_TIERS[tier].defaultModel;
}
