// The Enterprise demo campaign (Charles 2026-11-30: "I had no confidence that the best creators for my brief
// would be found… or that there really was an agent to agent relationship"; "How could I easily set up a pilot or
// demo?"). A sample brand, brief and creators, run through the same matching, pricing and negotiation code a real
// campaign uses — nothing is scripted but the sample data, so changing the budget changes what the agents say.
// Nothing is saved, sent or charged.
//
// Pure — the node:test suite loads this file directly.

import { DEFAULT_RIGHTS, expandPlan, formatUsd, NICHES, PLATFORMS, rightsSummary, type Platform, type PlannedDeliverable } from "../campaigns/catalog.ts";
import { factReasons, rankCandidates, scoreCandidate, type CandidateProfile, type MatchCampaign, type MatchResult } from "../campaigns/matching.ts";
import { creatorPrice, negotiate, plainMessage, type CreatorPrice, type NegotiationOutcome } from "../campaigns/pricing.ts";
import { CREATOR_LEVELS, creatorLevel } from "../campaigns/reputation.ts";

export const DEMO_BRAND = "Fernwood Skincare";

export const DEMO_PLAN: PlannedDeliverable[] = [
  { format: "tiktok_video", quantity: 1 },
  { format: "instagram_reel", quantity: 1 },
  { format: "youtube_short", quantity: 1 },
];

export const DEMO_BRIEF = {
  campaign: "Spring launch: Dew Serum",
  niches: ["skincare", "beauty"],
  product: "Dew Serum, a lightweight hydrating serum for sensitive skin, launching in April.",
  audience: "Women 22–35 who keep a simple routine and want visible glow without irritation.",
  message: "Glow you can feel in a week, gentle enough for every day.",
  must: ["Show the serum on bare skin in daylight", "Say it's fragrance-free", "End on the bottle with the launch date"],
  avoid: ["Before-and-after claims", "Medical words like 'cure' or 'treat'"],
  rights: DEFAULT_RIGHTS,
  dueInDays: 21,
};

export const DEMO_BUDGET = { min_cents: 60_000, max_cents: 400_000, default_cents: 200_000, step_cents: 5_000 };

export interface DemoCreator extends CandidateProfile {
  name: string;
  headline: string;
}

const creator = (c: Omit<DemoCreator, "minimum_cents" | "on_time_campaigns"> & { minimum_cents?: number; on_time_campaigns?: number }): DemoCreator => ({
  minimum_cents: 0,
  on_time_campaigns: c.completed_campaigns,
  ...c,
});

/** Six sample creators: a spread of prices, fits and track records, so the agents have real choices to make. */
export const DEMO_CREATORS: DemoCreator[] = [
  creator({
    user_id: "demo-maya",
    name: "Maya Torres",
    headline: "Morning routines and honest skincare reviews",
    niches: ["skincare", "beauty", "lifestyle"],
    platforms: ["tiktok", "instagram", "youtube"],
    formats: ["tiktok_video", "instagram_reel", "youtube_short"],
    portfolio_count: 9,
    rates: { short_video: 45_000 },
    flexibility_percent: 15,
    turnaround_days: 7,
    agent_can_accept: true,
    completed_campaigns: 18,
    rating_count: 12,
    rating_average: 4.9,
    hire_again_count: 11,
    deliverables_delivered: 52,
    deliverables_first_pass: 48,
  }),
  creator({
    user_id: "demo-ninefold",
    name: "Ninefold Studio",
    headline: "A small studio for beauty and fashion launches",
    niches: ["beauty", "fashion"],
    platforms: ["tiktok", "instagram", "youtube"],
    formats: ["tiktok_video", "instagram_reel", "youtube_short"],
    portfolio_count: 14,
    rates: { short_video: 70_000 },
    flexibility_percent: 10,
    turnaround_days: 10,
    agent_can_accept: false,
    completed_campaigns: 9,
    on_time_campaigns: 8,
    rating_count: 6,
    rating_average: 4.7,
    hire_again_count: 5,
  }),
  creator({
    user_id: "demo-jonah",
    name: "Jonah Reed",
    headline: "Calm, close-up product videos",
    niches: ["skincare", "wellness"],
    platforms: ["tiktok", "instagram"],
    formats: ["tiktok_video", "instagram_reel"],
    portfolio_count: 4,
    rates: { short_video: 30_000 },
    flexibility_percent: 20,
    turnaround_days: 5,
    agent_can_accept: true,
    completed_campaigns: 3,
    rating_count: 3,
    rating_average: 4.6,
    hire_again_count: 3,
  }),
  creator({
    user_id: "demo-priya",
    name: "Priya Nair",
    headline: "Travel and lifestyle, new to brand campaigns",
    niches: ["lifestyle", "travel"],
    platforms: ["tiktok", "instagram", "youtube"],
    formats: ["tiktok_video", "instagram_reel", "youtube_short"],
    portfolio_count: 2,
    rates: { short_video: 25_000 },
    flexibility_percent: 10,
    turnaround_days: 7,
    agent_can_accept: true,
    completed_campaigns: 0,
  }),
  creator({
    user_id: "demo-leo",
    name: "Leo Martins",
    headline: "Cinematic beauty films for big launches",
    niches: ["beauty", "skincare"],
    platforms: ["tiktok", "instagram", "youtube"],
    formats: ["tiktok_video", "instagram_reel", "youtube_short"],
    portfolio_count: 20,
    rates: { short_video: 140_000 },
    flexibility_percent: 10,
    turnaround_days: 14,
    agent_can_accept: true,
    completed_campaigns: 24,
    rating_count: 15,
    rating_average: 4.9,
    hire_again_count: 14,
  }),
  creator({
    user_id: "demo-ama",
    name: "Ama Owusu",
    headline: "Product photography with a soft, natural look",
    niches: ["beauty", "skincare"],
    platforms: ["instagram"],
    formats: ["instagram_post"],
    portfolio_count: 11,
    rates: { photo: 9_000 },
    flexibility_percent: 10,
    turnaround_days: 4,
    agent_can_accept: true,
    completed_campaigns: 7,
    rating_count: 5,
    rating_average: 4.8,
    hire_again_count: 5,
  }),
];

const LABELS = {
  niche: (key: string) => NICHES[key] ?? key,
  platform: (key: string) => PLATFORMS[key as Platform]?.label ?? key,
};

export interface DemoScore {
  creator: DemoCreator;
  level: string;
  result: MatchResult;
  shortlisted: boolean;
  /** Why they're on the shortlist, or why not. */
  reasons: string[];
}

export interface DemoDeal {
  creator: DemoCreator;
  price: CreatorPrice;
  outcome: NegotiationOutcome;
  messages: Array<{ from: "brand_agent" | "creator_agent"; text: string; amount_cents: number }>;
}

export interface DemoRun {
  pieces: string[];
  summary: string;
  rights: string;
  dueDate: string;
  scores: DemoScore[];
  deals: DemoDeal[];
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** The campaign the matching agent sees, at this budget. */
export function demoMatchCampaign(budgetCents: number, today: Date): MatchCampaign {
  return {
    niches: DEMO_BRIEF.niches,
    plan: DEMO_PLAN,
    rights: DEMO_BRIEF.rights,
    ceiling_cents: budgetCents,
    due_date: isoDate(new Date(today.getTime() + DEMO_BRIEF.dueInDays * 86_400_000)),
    today,
  };
}

/** Run the demo at a budget: every creator scored, the best three shortlisted, and each one's price agreed (or not). */
export function runDemo(budgetCents: number, today: Date): DemoRun {
  const campaign = demoMatchCampaign(budgetCents, today);
  const pieces = expandPlan(DEMO_PLAN).map((piece) => piece.title);
  const summary = `${pieces.length} piece${pieces.length === 1 ? "" : "s"} (${pieces.join(", ")})`;
  const shortlist = rankCandidates(campaign, DEMO_CREATORS);
  const picked = new Set(shortlist.map((row) => row.user_id));

  const scores: DemoScore[] = DEMO_CREATORS.map((c) => {
    const result = scoreCandidate(campaign, c);
    const shortlisted = picked.has(c.user_id);
    const reasons = result.eligible
      ? shortlisted
        ? factReasons(result.facts, LABELS)
        : ["Fits, but three creators fit better"]
      : [result.reason === "Well above the budget" ? `Lowest price is well above ${formatUsd(budgetCents)}` : "Doesn't make short videos"];
    return { creator: c, level: CREATOR_LEVELS[creatorLevel(c)].label, result, shortlisted, reasons };
  }).sort((a, b) => Number(b.shortlisted) - Number(a.shortlisted) || score(b) - score(a));

  const deals: DemoDeal[] = shortlist.map((row) => {
    const c = DEMO_CREATORS.find((x) => x.user_id === row.user_id)!;
    const price = creatorPrice(c, DEMO_PLAN, DEMO_BRIEF.rights, { dueDate: campaign.due_date, today })!;
    const outcome = negotiate({ ask_cents: price.ask_cents, floor_cents: price.floor_cents, ceiling_cents: budgetCents, agent_can_accept: c.agent_can_accept });
    const names = { brand: DEMO_BRAND, creator: c.name };
    return {
      creator: c,
      price,
      outcome,
      messages: outcome.steps.map((step) => ({ from: step.from, text: plainMessage(step, price.ask_cents, names, summary), amount_cents: step.amount_cents })),
    };
  });

  return { pieces, summary, rights: rightsSummary(DEMO_BRIEF.rights), dueDate: campaign.due_date!, scores, deals };
}

function score(s: DemoScore): number {
  return s.result.eligible ? s.result.score : -1;
}

/** What a deal means for the brand, in one line. */
export function dealLine(deal: DemoDeal): string {
  switch (deal.outcome.status) {
    case "ready":
      return `Agreed at ${formatUsd(deal.outcome.price_cents)}. Their agent can accept for them, so you can hire now.`;
    case "needs_creator":
      return `Agreed at ${formatUsd(deal.outcome.price_cents)}. ${deal.creator.name} confirms the job when you pick them.`;
    case "over_budget":
      return `Above your budget: the lowest ${deal.creator.name} can do is ${formatUsd(deal.outcome.counter_cents)}. You decide.`;
  }
}

// ── A demo for a client ─────────────────────────────────────────────────────

/** How long a client's or agency's name can be on the demo. */
export const DEMO_NAME_MAX = 60;

/**
 * A name for "Prepared by … for …" (Charles 2026-11-30: client demos). Letters, numbers, spaces and simple
 * punctuation only, so a shared link can't carry anything else onto the page. null when nothing is left.
 */
export function cleanDemoName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value
    .replace(/[^\p{L}\p{N} &.,'’\-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, DEMO_NAME_MAX)
    .trim();
  return name.length > 0 ? name : null;
}

/** The demo's link for a client, to send ahead of a meeting or open in one. */
export function demoLink(base: string, client: string | null, by: string | null): string {
  const params = new URLSearchParams();
  const forName = cleanDemoName(client);
  const byName = cleanDemoName(by);
  if (forName) params.set("for", forName);
  if (byName) params.set("by", byName);
  const query = params.toString();
  return `${base.replace(/\/$/, "")}/enterprise/demo${query ? `?${query}` : ""}`;
}

/** The line under the demo's title when it's for a client: honest that the brand on screen is a sample. */
export function preparedLine(client: string | null, by: string | null): string | null {
  if (!client) return null;
  return `Prepared ${by ? `by ${by} ` : ""}for ${client}. ${DEMO_BRAND} stands in for ${client}'s own products; in the workspace the agents work from ${client}'s brand kit, past results and your notes.`;
}
