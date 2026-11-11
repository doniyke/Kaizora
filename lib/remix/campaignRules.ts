// Campaign sets (§14 presets: "campaign variants", fashion multi-view sets,
// social aspect-ratio variants): one Keep / Change / Add plan run 2–6 times,
// varying ONE setting per run. Each variant is an ordinary job with its own
// blueprint, estimate, checks and version, so nothing new is charged or
// checked differently. Pure, so the expansion is testable.

import { z } from "zod";
import {
  CAMPAIGN_MAX_VARIANTS,
  IMAGE_ASPECT_RATIOS,
  VIDEO_ASPECT_RATIOS,
  VISUAL_CHANGE_ELEMENTS,
  type BlueprintInput,
  type CampaignTag,
  type ChangeElement,
} from "./blueprintRules.ts";
import { AD_FORMATS, AD_FORMAT_RECIPES, adFormatLabel, isAdFormat, type AdFormat } from "./adFormatRules.ts";

/** An ad type from its id ("ugc") or its label ("UGC", "Problem → Solution"). */
function adFormatFrom(v: string): AdFormat | null {
  const k = v.trim().toLowerCase();
  if (isAdFormat(k)) return k;
  return AD_FORMATS.find((f) => AD_FORMAT_RECIPES[f].label.toLowerCase() === k) ?? null;
}

export const CAMPAIGN_AXES = [...VISUAL_CHANGE_ELEMENTS, "aspect_ratio", "ad_format"] as const;
export type CampaignAxis = (typeof CAMPAIGN_AXES)[number];

export const campaignSetSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    vary: z.enum(CAMPAIGN_AXES as unknown as [string, ...string[]]),
    values: z.array(z.string().trim().min(1).max(300)).min(2).max(CAMPAIGN_MAX_VARIANTS),
  })
  .strict();
export type CampaignSet = z.infer<typeof campaignSetSchema>;

/** A starting set per preset, matching what the preset is for. */
export const CAMPAIGN_SUGGESTIONS: Record<string, { vary: CampaignAxis; values: string[] }> = {
  fashion: {
    vary: "camera",
    values: ["full body", "medium shot", "close-up", "back view", "walking towards camera", "detail of the garment"],
  },
  photographer: { vary: "lighting", values: ["golden hour backlight", "soft overcast light", "night city lights"] },
  product: { vary: "background", values: ["marble countertop", "outdoor picnic table", "minimal studio backdrop"] },
  advertiser: { vary: "ad_format", values: ["UGC", "DTC", "Testimonial"] },
  social: { vary: "aspect_ratio", values: ["9:16", "1:1", "16:9"] },
  game_dev: { vary: "location", values: ["snowy mountain pass", "neon city alley", "ancient forest ruins"] },
};

export type CampaignExpansion = { ok: true; inputs: BlueprintInput[] } | { ok: false; error: string };

/** One plan per variant, each tagged with the set's name and its own value. */
export function expandCampaign(base: BlueprintInput, raw: unknown): CampaignExpansion {
  const type = base.output.type;
  if (type === "audio") return { ok: false, error: "Campaign sets are for images and videos; make one track per run." };
  const parsed = campaignSetSchema.safeParse(raw);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    const error =
      field === "vary" ? "Choose a visual setting to vary."
      : field === "name" ? "Give the campaign set a name (up to 60 characters)."
      : `Add 2–${CAMPAIGN_MAX_VARIANTS} variants, one per line (each up to 300 characters).`;
    return { ok: false, error };
  }
  const set = parsed.data;

  const seen = new Set<string>();
  for (const v of set.values) {
    const k = v.toLowerCase();
    if (seen.has(k)) return { ok: false, error: `"${v}" is in the set twice.` };
    seen.add(k);
  }
  if (set.vary === "ad_format" && set.values.some((v) => !adFormatFrom(v))) {
    const bad = set.values.find((v) => !adFormatFrom(v));
    return { ok: false, error: `${bad} is not an ad type (${AD_FORMATS.map(adFormatLabel).join(", ")}).` };
  }
  if (set.vary === "aspect_ratio") {
    const allowed: readonly string[] = type === "video" ? VIDEO_ASPECT_RATIOS : IMAGE_ASPECT_RATIOS;
    const bad = set.values.find((v) => !allowed.includes(v));
    if (bad) return { ok: false, error: `${bad} is not an available ${type} aspect ratio (${allowed.join(", ")}).` };
  }

  const inputs = set.values.map((value, i): BlueprintInput => {
    const campaign: CampaignTag = { name: set.name, index: i + 1, total: set.values.length, vary: set.vary, value };
    if (set.vary === "aspect_ratio") {
      return { ...base, output: { ...base.output, aspectRatio: value } as BlueprintInput["output"], campaign };
    }
    if (set.vary === "ad_format") {
      const adFormat = adFormatFrom(value)!;
      return { ...base, adFormat, campaign: { ...campaign, value: adFormatLabel(adFormat) } };
    }
    return { ...base, change: { ...base.change, [set.vary as ChangeElement]: value }, campaign };
  });
  return { ok: true, inputs };
}

/** The version name a campaign variant gets, e.g. "Spring drop · close-up". */
export function campaignVersionLabel(campaign: CampaignTag | undefined | null): string | null {
  if (!campaign) return null;
  return `${campaign.name} · ${campaign.value}`.slice(0, 80);
}

/** One idempotency key per variant of one reviewed set: re-sending never charges twice. */
export function campaignJobKey(setKey: string, index: number): string {
  return `${setKey}-${index}`;
}

/**
 * B-roll pack (Social preset, §14 "B-roll"): a campaign set of short
 * supporting video clips, one shot type per clip, varying the action. Each
 * clip keeps the plan above (subject, product, style) and is an ordinary run.
 */
export const BROLL_PACK = {
  name: "B-roll",
  vary: "action" as CampaignAxis,
  values: [
    "B-roll: slow push-in on a close-up detail of the subject, no one talking to camera",
    "B-roll: hands using or handling the subject, close framing, no one talking to camera",
    "B-roll: wide establishing shot of the setting, slow pan, no one talking to camera",
    "B-roll: slow orbit around the subject, shallow depth of field, no one talking to camera",
    "B-roll: cutaway to the surroundings and ambient life, no one talking to camera",
    "B-roll: slow-motion moment of the subject in use, no one talking to camera",
  ],
};

export const BROLL_NOTE = "B-roll pack: 6 short supporting clips of the same subject, no one speaking to camera. Edit or remove lines before reviewing.";
