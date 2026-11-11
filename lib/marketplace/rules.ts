// Pure rules for the brand-to-creator production marketplace (Charles's v1.0
// requirements §7–17, §39–44). No server imports, so every rule is testable.

import { z } from "zod";

// ── Project statuses (§17), in workflow order ────────────────────────────────
export const PROJECT_STATUSES = [
  "brief_submitted",
  "brief_generated",
  "brief_approved",
  "matching",
  "creators_contacted",
  "creator_selected",
  "quote_requested",
  "quote_submitted",
  "quote_approved",
  "production",
  "creator_review",
  "brand_review",
  "watermarked_approval",
  "final_approval",
  "payment_processing",
  "completed",
  "distributed",
  "cancelled",
] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const STATUS_LABELS: Record<ProjectStatus, string> = {
  brief_submitted: "Brief submitted",
  brief_generated: "Brief generated",
  brief_approved: "Brief approved",
  matching: "Matching",
  creators_contacted: "Creators contacted",
  creator_selected: "Creator selected",
  quote_requested: "Quote requested",
  quote_submitted: "Quote submitted",
  quote_approved: "Quote approved",
  production: "Production",
  creator_review: "Creator review",
  brand_review: "Brand review",
  watermarked_approval: "Watermarked approval",
  final_approval: "Final approval",
  payment_processing: "Payment processing",
  completed: "Completed",
  distributed: "Distributed",
  cancelled: "Cancelled",
};

/** Allowed moves. Going back is allowed only where the workflow loops (regenerate, revise, re-quote). */
const TRANSITIONS: Record<ProjectStatus, ProjectStatus[]> = {
  brief_submitted: ["brief_generated", "cancelled"],
  brief_generated: ["brief_generated", "brief_approved", "cancelled"],
  brief_approved: ["matching", "cancelled"],
  matching: ["creators_contacted", "brief_approved", "cancelled"],
  creators_contacted: ["creator_selected", "matching", "cancelled"],
  creator_selected: ["quote_requested", "cancelled"],
  quote_requested: ["quote_submitted", "creators_contacted", "cancelled"],
  quote_submitted: ["quote_approved", "quote_requested", "cancelled"],
  quote_approved: ["production", "cancelled"],
  production: ["creator_review", "cancelled"],
  creator_review: ["brand_review", "production", "cancelled"],
  brand_review: ["watermarked_approval", "production", "cancelled"],
  watermarked_approval: ["final_approval", "production", "cancelled"],
  final_approval: ["payment_processing", "cancelled"],
  payment_processing: ["completed", "final_approval"],
  completed: ["distributed"],
  distributed: ["distributed"],
  cancelled: [],
};

export function canTransition(from: ProjectStatus, to: ProjectStatus): boolean {
  return TRANSITIONS[from]?.includes(to) ?? false;
}

export function statusIndex(status: ProjectStatus): number {
  return PROJECT_STATUSES.indexOf(status);
}

// ── Brand intake (§6) ───────────────────────────────────────────────────────
const text = (max: number) => z.string().trim().max(max);
export const intakeSchema = z
  .object({
    concept: z.string().trim().min(10, "Describe what you need in a sentence or two.").max(4000),
    product: text(500).optional(),
    target_audience: text(500).optional(),
    platform: text(200).optional(),
    content_type: text(200).optional(),
    deliverables: text(1000).optional(),
    messaging: text(1000).optional(),
    brand_colors: text(300).optional(),
    voice_requirements: text(500).optional(),
    legal_restrictions: text(1000).optional(),
    usage_requirements: text(1000).optional(),
    reference_examples: text(1000).optional(),
    budget_min_cents: z.number().int().min(0).max(100_000_000).optional(),
    budget_max_cents: z.number().int().min(0).max(100_000_000).optional(),
    due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  })
  .strict()
  .refine((v) => v.budget_min_cents === undefined || v.budget_max_cents === undefined || v.budget_min_cents <= v.budget_max_cents, {
    message: "The minimum budget is above the maximum.",
    path: ["budget_min_cents"],
  });
export type Intake = z.infer<typeof intakeSchema>;

// ── Brief (§7) ──────────────────────────────────────────────────────────────
export const CREATOR_CATEGORIES = [
  "ai_ugc", "short_form_ads", "product_video", "ai_spokesperson", "ecommerce_creative", "social_ads",
  "fashion", "photography", "music", "animation", "film", "influencer",
] as const;
export type CreatorCategory = (typeof CREATOR_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<CreatorCategory, string> = {
  ai_ugc: "AI UGC",
  short_form_ads: "Short-form advertisements",
  product_video: "Product videos",
  ai_spokesperson: "AI spokesperson",
  ecommerce_creative: "Ecommerce creative",
  social_ads: "Social media advertisements",
  fashion: "Fashion",
  photography: "Photography",
  music: "Music",
  animation: "Animation",
  film: "Film",
  influencer: "Influencer content",
};

export const briefSchema = z.object({
  title: text(160).min(3),
  objective: text(1000).min(5),
  product: text(500).default(""),
  target_audience: text(500).default(""),
  platform: text(200).default(""),
  content_type: z.enum(["image", "video", "audio", "mixed"]).default("video"),
  creative_direction: text(2000).min(5),
  required_assets: z.array(text(300)).max(20).default([]),
  deliverables: z.array(text(300)).min(1).max(20),
  duration_seconds: z.number().int().min(0).max(3600).nullable().default(null),
  aspect_ratio: text(20).default(""),
  tone: text(300).default(""),
  messaging: text(1000).default(""),
  call_to_action: text(300).default(""),
  estimated_complexity: z.enum(["low", "medium", "high"]).default("medium"),
  suggested_creator_category: z.enum(CREATOR_CATEGORIES),
  budget_min_cents: z.number().int().min(0).nullable().default(null),
  budget_max_cents: z.number().int().min(0).nullable().default(null),
  timeline_days: z.number().int().min(1).max(365).nullable().default(null),
  licensing_requirements: text(1000).default("Exclusive rights to the final deliverables after payment."),
  required_capabilities: z.array(text(100)).max(20).default([]),
});
export type Brief = z.infer<typeof briefSchema>;

export function parseBriefs(raw: unknown): { ok: true; briefs: Brief[] } | { ok: false; error: string } {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, "").trim());
    } catch {
      return { ok: false, error: "The brief generator returned something that isn't valid JSON." };
    }
  }
  const list = Array.isArray(value) ? value : (value as { briefs?: unknown })?.briefs;
  if (!Array.isArray(list) || list.length === 0) return { ok: false, error: "No briefs were generated." };
  const briefs: Brief[] = [];
  for (const item of list.slice(0, 3)) {
    const parsed = briefSchema.safeParse(item);
    if (parsed.success) briefs.push(parsed.data);
  }
  return briefs.length ? { ok: true, briefs } : { ok: false, error: "The generated briefs were incomplete." };
}

// ── Creator matching (§9–10) ────────────────────────────────────────────────
export type MatchCreator = {
  creator_id: string;
  display_name: string | null;
  categories: string[];
  content_types: string[];
  capabilities: string[];
  base_price_cents: number | null;
  min_project_cents: number | null;
  turnaround_days: number | null;
  available: boolean;
  /** 1–5, null when the creator has no ratings yet. */
  rating: number | null;
  rating_count: number;
  completed_projects: number;
  /** Approved portfolio items, with what they are. */
  portfolio: Array<{ id: string; title: string; category: string | null; content_type: string | null; description: string | null }>;
};

export type MatchBreakdown = { category: number; relevance: number; price: number; quality: number; satisfaction: number };
export type MatchResult = { creator_id: string; score: number; breakdown: MatchBreakdown; explanation: string; portfolio_ids: string[] };

// Weights: demonstrated capability first (§9 "prioritize demonstrated capability").
const WEIGHTS: MatchBreakdown = { category: 25, relevance: 35, price: 15, quality: 15, satisfaction: 10 };

const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3));

function overlap(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n / Math.min(a.size, b.size);
}

/** Portfolio items that match the brief's category or format, best first. */
function relevantPortfolio(brief: Brief, creator: MatchCreator) {
  const briefWords = words(`${brief.title} ${brief.objective} ${brief.product} ${brief.platform} ${brief.creative_direction}`);
  return creator.portfolio
    .map((item) => {
      let s = 0;
      if (item.category === brief.suggested_creator_category) s += 2;
      if (item.content_type && (item.content_type === brief.content_type || brief.content_type === "mixed")) s += 1;
      s += overlap(briefWords, words(`${item.title} ${item.description ?? ""}`)) * 2;
      return { item, s };
    })
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s);
}

export function scoreCreator(brief: Brief, creator: MatchCreator): MatchResult {
  const relevant = relevantPortfolio(brief, creator);

  const category = creator.categories.includes(brief.suggested_creator_category) ? 1 : 0;
  // Demonstrated work: up to 3 relevant examples count; the right format is required to score high.
  const formatOk = brief.content_type === "mixed" || creator.content_types.includes(brief.content_type);
  const relevance = Math.min(1, relevant.length / 3) * (formatOk ? 1 : 0.4);

  const budget = brief.budget_max_cents;
  const price = creator.base_price_cents ?? creator.min_project_cents;
  let priceFit = 0.5; // unknown either side
  if (budget && price) priceFit = price <= budget ? 1 : Math.max(0, 1 - (price - budget) / budget);
  if (budget && creator.min_project_cents && creator.min_project_cents > budget) priceFit = Math.min(priceFit, 0.2);

  const quality = Math.min(1, creator.completed_projects / 10) * 0.6 + Math.min(1, creator.portfolio.length / 6) * 0.4;
  const satisfaction = creator.rating === null ? 0.5 : Math.max(0, (creator.rating - 1) / 4);

  const breakdown: MatchBreakdown = { category, relevance, price: priceFit, quality, satisfaction };
  let score = 0;
  for (const k of Object.keys(WEIGHTS) as Array<keyof MatchBreakdown>) score += WEIGHTS[k] * breakdown[k];
  if (!creator.available) score *= 0.5;

  return {
    creator_id: creator.creator_id,
    score: Math.round(score * 100) / 100,
    breakdown,
    explanation: explainMatch(brief, creator, relevant.length, priceFit),
    portfolio_ids: relevant.slice(0, 4).map((r) => r.item.id),
  };
}

/** Plain-language reasons built only from real data (§10: transparency over an unexplained ranking). */
export function explainMatch(brief: Brief, creator: MatchCreator, relevantCount: number, priceFit: number): string {
  const parts: string[] = [];
  const cat = CATEGORY_LABELS[brief.suggested_creator_category];
  if (creator.categories.includes(brief.suggested_creator_category)) parts.push(`works in ${cat}`);
  if (relevantCount > 0) parts.push(`has ${relevantCount} relevant portfolio example${relevantCount === 1 ? "" : "s"}`);
  if (creator.completed_projects > 0) parts.push(`has completed ${creator.completed_projects} Kaizora project${creator.completed_projects === 1 ? "" : "s"}`);
  if (creator.rating !== null && creator.rating_count > 0) parts.push(`averages ${creator.rating.toFixed(1)}/5 from ${creator.rating_count} rating${creator.rating_count === 1 ? "" : "s"}`);
  if (brief.budget_max_cents && (creator.base_price_cents ?? creator.min_project_cents)) {
    parts.push(priceFit >= 1 ? "prices within your budget" : "prices above your budget");
  }
  if (!creator.available) parts.push("is currently marked unavailable");
  if (parts.length === 0) return "Matched on general fit; this creator has little matching data yet.";
  const sentence = parts.join(", ").replace(/, ([^,]*)$/, " and $1");
  return `Matched because this creator ${sentence}.`;
}

/** The top three (§10). Creators with no category or format fit are only used to fill gaps. */
export function topMatches(brief: Brief, creators: MatchCreator[], n = 3): MatchResult[] {
  return creators
    .map((c) => scoreCreator(brief, c))
    .sort((a, b) => b.score - a.score || a.creator_id.localeCompare(b.creator_id))
    .slice(0, n);
}

// ── Quotes (§15–16) ─────────────────────────────────────────────────────────
export const quoteSchema = z
  .object({
    amount_cents: z.number().int().min(100, "A quote must be at least 1.00.").max(100_000_000),
    delivery_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-11-30.").optional(),
    revisions: z.number().int().min(0).max(20).default(1),
    requirements: text(2000).optional(),
    notes: text(2000).optional(),
    licensing_terms: text(2000).optional(),
    valid_days: z.number().int().min(1).max(60).default(7),
  })
  .strict();
export type QuoteInput = z.infer<typeof quoteSchema>;

export function isQuoteExpired(quote: { expires_at: string | null; status: string }, now = Date.now()): boolean {
  return quote.status === "submitted" && quote.expires_at !== null && new Date(quote.expires_at).getTime() < now;
}

// ── Access (§60) ────────────────────────────────────────────────────────────
export type ProjectRole = "brand" | "creator" | "candidate" | null;

/** Who the user is on this project. Candidates (contacted matches) may read the brief only. */
export function roleOn(
  project: { brand_id: string; creator_id: string | null },
  userId: string,
  matches: Array<{ creator_id: string; status: string }> = [],
): ProjectRole {
  if (project.brand_id === userId) return "brand";
  if (project.creator_id === userId) return "creator";
  if (matches.some((m) => m.creator_id === userId && (m.status === "contacted" || m.status === "selected"))) return "candidate";
  return null;
}

// ── Watermark (§41) ─────────────────────────────────────────────────────────
export const WATERMARK_TEXT = "KAIZORA PREVIEW · NOT LICENSED FOR USE";

// ── Project payout split (§43), mirroring the existing marketplace sale split ──
// amount − Stripe processing fee = net; platform fee = floor(net × fee%); creator gets the rest.
export function projectPayoutSplit(amountCents: number, stripeFeeCents: number, platformFeePercent: number) {
  const amount = Math.max(0, Math.round(amountCents));
  const stripeFee = Math.min(amount, Math.max(0, Math.round(stripeFeeCents)));
  const net = amount - stripeFee;
  const pct = Math.min(100, Math.max(0, platformFeePercent));
  const platformFee = Math.floor((net * pct) / 100);
  return { amount_cents: amount, stripe_fee_cents: stripeFee, platform_fee_cents: platformFee, creator_amount_cents: net - platformFee };
}

/** Same estimate the existing marketplace uses when Stripe hasn't reported the real fee yet. */
export const estimateStripeFeeCents = (amountCents: number) => (amountCents > 0 ? Math.round((amountCents * 290) / 10_000 + 30) : 0);
