// The vocabulary of a campaign: what can be ordered, for which platform, in
// what shape; what rights a brand can buy and how each moves the price; what
// creators can say they cover; and the statuses both sides see.
//
// Pure — the node:test suite loads this file directly.

import type { AspectLabel } from "../agency/deliveryFormat.ts";

export type Platform = "instagram" | "tiktok" | "youtube";
export type DeliverableModality = "video" | "image" | "audio";
export type RateKey = "short_video" | "long_video" | "photo" | "audio";

export const PLATFORMS: Record<Platform, { label: string }> = {
  instagram: { label: "Instagram" },
  tiktok: { label: "TikTok" },
  youtube: { label: "YouTube" },
};

export function isPlatform(value: unknown): value is Platform {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(PLATFORMS, value);
}

export const RATE_KEYS: Record<RateKey, { label: string; hint: string }> = {
  short_video: { label: "Short video", hint: "Reels, TikToks, Shorts, Stories — up to about 90 seconds" },
  long_video: { label: "Long video", hint: "YouTube videos and widescreen cuts" },
  photo: { label: "Photo", hint: "Feed, product and square photos" },
  audio: { label: "Audio", hint: "Voiceovers and audio spots" },
};

export interface DeliverableFormat {
  key: string;
  label: string;
  modality: DeliverableModality;
  platform: Platform | null;
  aspect: AspectLabel | null;
  minSeconds: number | null;
  maxSeconds: number | null;
  /** Past this the platform won't take it as this format at all. */
  hardMaxSeconds: number | null;
  rateKey: RateKey;
}

export const FORMATS: DeliverableFormat[] = [
  { key: "instagram_reel", label: "Instagram Reel", modality: "video", platform: "instagram", aspect: "9:16", minSeconds: 5, maxSeconds: 90, hardMaxSeconds: 900, rateKey: "short_video" },
  { key: "instagram_story", label: "Instagram Story", modality: "video", platform: "instagram", aspect: "9:16", minSeconds: 3, maxSeconds: 60, hardMaxSeconds: 60, rateKey: "short_video" },
  { key: "instagram_photo", label: "Instagram feed photo", modality: "image", platform: "instagram", aspect: "4:5", minSeconds: null, maxSeconds: null, hardMaxSeconds: null, rateKey: "photo" },
  { key: "tiktok_video", label: "TikTok video", modality: "video", platform: "tiktok", aspect: "9:16", minSeconds: 5, maxSeconds: 60, hardMaxSeconds: 600, rateKey: "short_video" },
  { key: "youtube_short", label: "YouTube Short", modality: "video", platform: "youtube", aspect: "9:16", minSeconds: 5, maxSeconds: 60, hardMaxSeconds: 180, rateKey: "short_video" },
  { key: "youtube_video", label: "YouTube video", modality: "video", platform: "youtube", aspect: "16:9", minSeconds: 30, maxSeconds: 900, hardMaxSeconds: null, rateKey: "long_video" },
  { key: "square_video", label: "Square video (feeds and ads)", modality: "video", platform: null, aspect: "1:1", minSeconds: 5, maxSeconds: 60, hardMaxSeconds: null, rateKey: "short_video" },
  { key: "widescreen_video", label: "Widescreen video (web and ads)", modality: "video", platform: null, aspect: "16:9", minSeconds: 10, maxSeconds: 300, hardMaxSeconds: null, rateKey: "long_video" },
  { key: "product_photo", label: "Product photo", modality: "image", platform: null, aspect: null, minSeconds: null, maxSeconds: null, hardMaxSeconds: null, rateKey: "photo" },
  { key: "square_photo", label: "Square photo", modality: "image", platform: null, aspect: "1:1", minSeconds: null, maxSeconds: null, hardMaxSeconds: null, rateKey: "photo" },
  { key: "voiceover", label: "Voiceover or audio spot", modality: "audio", platform: null, aspect: null, minSeconds: 5, maxSeconds: 120, hardMaxSeconds: null, rateKey: "audio" },
];

const FORMAT_BY_KEY = new Map(FORMATS.map((format) => [format.key, format]));

export function formatFor(key: string | null | undefined): DeliverableFormat | null {
  return (key && FORMAT_BY_KEY.get(key)) || null;
}

export const NICHES: Record<string, string> = {
  beauty: "Beauty",
  skincare: "Skincare",
  fashion: "Fashion",
  fitness: "Fitness",
  wellness: "Wellness",
  food: "Food and drink",
  travel: "Travel",
  tech: "Tech",
  gaming: "Gaming",
  home: "Home and decor",
  parenting: "Parenting and family",
  pets: "Pets",
  finance: "Finance",
  education: "Education",
  music: "Music",
  sports: "Sports",
  automotive: "Automotive",
  outdoors: "Outdoors",
  lifestyle: "Lifestyle",
  comedy: "Comedy",
  art: "Art and design",
  business: "Business and B2B",
};

export function isNiche(value: unknown): value is string {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(NICHES, value);
}

export type CampaignGoal = "awareness" | "launch" | "sales" | "engagement" | "evergreen";

export const GOALS: Record<CampaignGoal, { label: string; hint: string }> = {
  awareness: { label: "Get the brand seen", hint: "Reach new people who fit the audience" },
  launch: { label: "Launch a product", hint: "Make noise around something new" },
  sales: { label: "Drive sales", hint: "Content that sends people to buy" },
  engagement: { label: "Grow engagement", hint: "Comments, shares and saves" },
  evergreen: { label: "Content to reuse", hint: "Ads, website, email and product pages" },
};

export function isGoal(value: unknown): value is CampaignGoal {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(GOALS, value);
}

// ── Rights ──────────────────────────────────────────────────────────────────
//
// Wider usage, a longer term and exclusivity are worth more to the brand and
// cost the creator more, so each multiplies the creator's rate. These are
// the usual shape of creator usage fees, kept simple enough to read on a quote.

export type Usage = "organic" | "paid" | "all_media";
export type Territory = "worldwide" | "us" | "eu" | "uk";
export type Exclusivity = "none" | "exclusive";

export const USAGE: Record<Usage, { label: string; hint: string; multiplier: number }> = {
  organic: { label: "Organic social", hint: "Posts on the brand's own accounts", multiplier: 1 },
  paid: { label: "Organic and paid ads", hint: "Posts plus paid social ads", multiplier: 1.3 },
  all_media: { label: "All media", hint: "Ads, website, email, print and TV", multiplier: 1.6 },
};

/** Months; 0 means perpetual. */
export const TERMS: Array<{ months: number; label: string; multiplier: number }> = [
  { months: 3, label: "3 months", multiplier: 1 },
  { months: 6, label: "6 months", multiplier: 1.1 },
  { months: 12, label: "12 months", multiplier: 1.25 },
  { months: 0, label: "Perpetual", multiplier: 1.6 },
];

export const TERRITORIES: Record<Territory, { label: string }> = {
  worldwide: { label: "Worldwide" },
  us: { label: "United States" },
  eu: { label: "European Union" },
  uk: { label: "United Kingdom" },
};

export const EXCLUSIVITY: Record<Exclusivity, { label: string; hint: string; multiplier: number }> = {
  none: {
    label: "Non-exclusive",
    hint: "The creator may also sell the work elsewhere, but never with your brand in it",
    multiplier: 1,
  },
  exclusive: { label: "Exclusive", hint: "Only you may use the work", multiplier: 1.3 },
};

export interface RightsTerms {
  usage: Usage;
  term_months: number;
  territory: Territory;
  exclusivity: Exclusivity;
}

export const DEFAULT_RIGHTS: RightsTerms = {
  usage: "organic",
  term_months: 12,
  territory: "worldwide",
  exclusivity: "none",
};

/** Whatever was stored or sent, as valid terms (unknown values fall back to the defaults). */
export function normalizeRights(value: unknown): RightsTerms {
  const input = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const term = Number(input.term_months);
  return {
    usage: typeof input.usage === "string" && input.usage in USAGE ? (input.usage as Usage) : DEFAULT_RIGHTS.usage,
    term_months: TERMS.some((option) => option.months === term) ? term : DEFAULT_RIGHTS.term_months,
    territory:
      typeof input.territory === "string" && input.territory in TERRITORIES
        ? (input.territory as Territory)
        : DEFAULT_RIGHTS.territory,
    exclusivity:
      typeof input.exclusivity === "string" && input.exclusivity in EXCLUSIVITY
        ? (input.exclusivity as Exclusivity)
        : DEFAULT_RIGHTS.exclusivity,
  };
}

export function termLabel(months: number): string {
  return TERMS.find((option) => option.months === months)?.label ?? `${months} months`;
}

/** "Organic and paid ads · 12 months · Worldwide · Non-exclusive" */
export function rightsSummary(rights: RightsTerms): string {
  return [
    USAGE[rights.usage].label,
    termLabel(rights.term_months),
    TERRITORIES[rights.territory].label,
    EXCLUSIVITY[rights.exclusivity].label,
  ].join(" · ");
}

// ── Plan ────────────────────────────────────────────────────────────────────

export interface PlannedDeliverable {
  format: string;
  quantity: number;
}

export const MAX_DELIVERABLES = 12;

/** Known formats only, quantities 1–6, the same format merged, at most 12 pieces in all. */
export function normalizePlan(value: unknown): PlannedDeliverable[] {
  const merged = new Map<string, number>();
  for (const row of Array.isArray(value) ? value : []) {
    const format = (row as { format?: unknown })?.format;
    const quantity = Math.floor(Number((row as { quantity?: unknown })?.quantity ?? 1));
    if (typeof format !== "string" || !formatFor(format) || !Number.isFinite(quantity) || quantity < 1) continue;
    merged.set(format, Math.min(6, (merged.get(format) ?? 0) + quantity));
  }
  const plan: PlannedDeliverable[] = [];
  let total = 0;
  for (const [format, quantity] of merged) {
    const allowed = Math.min(quantity, MAX_DELIVERABLES - total);
    if (allowed <= 0) break;
    plan.push({ format, quantity: allowed });
    total += allowed;
  }
  return plan;
}

/** Platforms the plan posts to, in catalog order. */
export function platformsForPlan(plan: PlannedDeliverable[]): Platform[] {
  const used = new Set(plan.map((row) => formatFor(row.format)?.platform).filter(Boolean));
  return (Object.keys(PLATFORMS) as Platform[]).filter((platform) => used.has(platform));
}

/** Rate keys the plan needs priced — a creator without one of these can't quote. */
export function rateKeysForPlan(plan: PlannedDeliverable[]): RateKey[] {
  return Array.from(new Set(plan.map((row) => formatFor(row.format)?.rateKey).filter(Boolean))) as RateKey[];
}

export function modalitiesForPlan(plan: PlannedDeliverable[]): DeliverableModality[] {
  return Array.from(new Set(plan.map((row) => formatFor(row.format)?.modality).filter(Boolean))) as DeliverableModality[];
}

/** One row per piece: "Instagram Reel 1", "Instagram Reel 2", "TikTok video". */
export function expandPlan(plan: PlannedDeliverable[]): Array<{ format: DeliverableFormat; title: string }> {
  const pieces: Array<{ format: DeliverableFormat; title: string }> = [];
  for (const row of plan) {
    const format = formatFor(row.format);
    if (!format) continue;
    for (let index = 1; index <= row.quantity; index += 1) {
      pieces.push({ format, title: row.quantity > 1 ? `${format.label} ${index}` : format.label });
    }
  }
  return pieces;
}

// ── Statuses ────────────────────────────────────────────────────────────────

export type CampaignStatus =
  | "drafting_brief"
  | "brief_review"
  | "matching"
  | "choosing"
  | "awaiting_creator"
  | "awaiting_payment"
  | "in_production"
  | "delivering"
  | "delivered"
  | "completed"
  | "cancelled";

export type CampaignStage = "brief" | "creators" | "production" | "delivery" | "posting";

export const STAGES: Array<{ key: CampaignStage; label: string }> = [
  { key: "brief", label: "Brief" },
  { key: "creators", label: "Creator" },
  { key: "production", label: "Production" },
  { key: "delivery", label: "Delivery" },
  { key: "posting", label: "Posting" },
];

export const CAMPAIGN_STATUS: Record<CampaignStatus, { label: string; stage: CampaignStage | null }> = {
  drafting_brief: { label: "Brief agent is writing", stage: "brief" },
  brief_review: { label: "Brief ready for review", stage: "brief" },
  matching: { label: "Finding creators", stage: "creators" },
  choosing: { label: "Pick a creator", stage: "creators" },
  awaiting_creator: { label: "Waiting for the creator", stage: "creators" },
  awaiting_payment: { label: "Ready to pay", stage: "creators" },
  in_production: { label: "In production", stage: "production" },
  delivering: { label: "Releasing files and payment", stage: "delivery" },
  delivered: { label: "Delivered", stage: "posting" },
  completed: { label: "Completed", stage: "posting" },
  cancelled: { label: "Cancelled", stage: null },
};

export function isCampaignStatus(value: unknown): value is CampaignStatus {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(CAMPAIGN_STATUS, value);
}

export type QuoteStatus =
  | "negotiating"
  | "ready"
  | "needs_creator"
  | "over_budget"
  | "requested"
  | "confirmed"
  | "hired"
  | "declined"
  | "expired"
  | "not_chosen"
  | "withdrawn"
  | "cancelled";

export const QUOTE_STATUS: Record<QuoteStatus, { brand: string; creator: string }> = {
  negotiating: { brand: "Agents negotiating", creator: "Your agent is negotiating" },
  ready: { brand: "Agreed — hire now", creator: "Your agent agreed this price" },
  needs_creator: { brand: "Agreed by the agents — the creator confirms when you pick them", creator: "Your agent agreed a price" },
  over_budget: { brand: "Above your budget", creator: "Below your lowest price" },
  requested: { brand: "Waiting for the creator", creator: "The brand picked you — confirm or decline" },
  confirmed: { brand: "Creator confirmed — ready to pay", creator: "Confirmed — waiting for the brand to pay" },
  hired: { brand: "Hired", creator: "Hired" },
  declined: { brand: "Creator declined", creator: "You declined" },
  expired: { brand: "Creator didn't answer in time", creator: "Expired" },
  not_chosen: { brand: "Not chosen", creator: "The brand went with another creator" },
  withdrawn: { brand: "Creator withdrew", creator: "You withdrew" },
  cancelled: { brand: "Cancelled", creator: "Cancelled" },
};

/** Statuses the brand can still act on in the shortlist. */
export const OPEN_QUOTE_STATUSES: ReadonlySet<QuoteStatus> = new Set(["ready", "needs_creator", "over_budget"]);

export type DeliverableStatus = "todo" | "checking" | "in_review" | "changes_requested" | "approved";

export const DELIVERABLE_STATUS: Record<DeliverableStatus, { label: string }> = {
  todo: { label: "To do" },
  checking: { label: "Checking" },
  in_review: { label: "In review" },
  changes_requested: { label: "Changes requested" },
  approved: { label: "Approved" },
};

/** How long a picked creator has to confirm before the brand can move on. */
export const CREATOR_RESPONSE_HOURS = 48;

/** KAIZORA's fee on top of the creator's price, unless platform_settings says otherwise. */
export const DEFAULT_CAMPAIGN_FEE_PERCENT = 10;

export function formatUsd(cents: number | null | undefined): string {
  const value = Number(cents ?? 0) / 100;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: Number.isInteger(value) ? 0 : 2,
  }).format(value);
}
