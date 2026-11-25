// Which model each tier runs on right now: the admin's choice, kept in
// platform_settings, read by the Gemini and Vertex wrappers on every call.
//
// Calls can't wait on the database, so the choice is held for a minute; a
// change reaches every server within that. If the settings can't be read the
// last good choice stands, then the defaults: a settings outage must never
// stop the app reaching a model.

import { supabaseAdmin } from "@/lib/supabaseServer";
import {
  activeModel,
  AI_MODELS,
  MODEL_TIERS,
  modelSettingKey,
  modelTierOf,
  TIER_ORDER,
  type ModelTier,
} from "@/lib/ai/modelTiers";

const HOLD_MS = 60_000;

type SavedModels = Partial<Record<ModelTier, string>>;

let held: { until: number; models: Promise<SavedModels> } | null = null;
let lastGood: SavedModels = {};

async function readSaved(): Promise<SavedModels> {
  try {
    const { data, error } = await supabaseAdmin
      .from("platform_settings")
      .select("key, value_text")
      .in("key", TIER_ORDER.map(modelSettingKey));
    if (error) throw new Error(error.message);
    const models: SavedModels = {};
    for (const tier of TIER_ORDER) {
      const value = data?.find((row) => row.key === modelSettingKey(tier))?.value_text;
      if (value) models[tier] = value;
    }
    lastGood = models;
    return models;
  } catch (error) {
    console.error("[ai/models] could not read the model settings", error);
    return lastGood;
  }
}

function savedModels(): Promise<SavedModels> {
  if (!held || Date.now() >= held.until) {
    held = { until: Date.now() + HOLD_MS, models: readSaved() };
  }
  return held.models;
}

/** Forget the held choice, so a change shows at once on this server. */
export function forgetSavedModels(): void {
  held = null;
}

/** The real model for a tier. Anything that isn't a tier comes back as it went in. */
export async function resolveModel(model: string): Promise<string> {
  const tier = modelTierOf(model);
  return tier ? activeModel(tier, await savedModels()) : model;
}

/** Debug text that names tiers, with the real models in their place. */
export async function withRealModels(text: string): Promise<string> {
  let named = text;
  for (const tier of TIER_ORDER) {
    named = named.replaceAll(AI_MODELS[tier], await resolveModel(AI_MODELS[tier]));
  }
  return named;
}

export interface TierStatus {
  tier: ModelTier;
  label: string;
  use: string;
  defaultModel: string;
  suggested: readonly string[];
  active: string;
  isDefault: boolean;
  updatedAt: string | null;
}

/** Every tier as it stands, read fresh for the settings page. */
export async function tierStatuses(): Promise<{ tiers: TierStatus[]; error: string | null }> {
  const { data, error } = await supabaseAdmin
    .from("platform_settings")
    .select("key, value_text, updated_at")
    .in("key", TIER_ORDER.map(modelSettingKey));

  const tiers = TIER_ORDER.map((tier) => {
    const row = data?.find((entry) => entry.key === modelSettingKey(tier));
    const active = activeModel(tier, { [tier]: row?.value_text });
    return {
      tier,
      ...MODEL_TIERS[tier],
      active,
      isDefault: active === MODEL_TIERS[tier].defaultModel,
      updatedAt: row?.updated_at ?? null,
    };
  });
  return { tiers, error: error?.message ?? null };
}
