// The matching agent's scoring: how well an open creator fits a campaign.
//
// Deterministic and explainable — every point comes from something the
// creator said about themselves or has done on KAIZORA, and the facts are
// stored with the shortlist. The model only puts the "why" into words.
//
// Out of 100: niche 25, platform 20, budget 20, track record 20 (delivery
// record and brand reviews, see reputation.ts), portfolio 10, timing 5.
//
// Pure — the node:test suite loads this file directly.

import {
  platformsForPlan,
  rateKeysForPlan,
  type PlannedDeliverable,
  type RightsTerms,
} from "./catalog.ts";
import { creatorPrice, daysUntil, type CreatorTerms } from "./pricing.ts";
import {
  creatorLevel,
  firstPassRate,
  onTimeRate,
  ratingSummary,
  trackRecordPoints,
  weightedRating,
  type CreatorLevel,
  type ReputationStats,
} from "./reputation.ts";

export interface CandidateProfile extends CreatorTerms, ReputationStats {
  user_id: string;
  niches: string[];
  platforms: string[];
  formats: string[];
  portfolio_count: number;
}

export interface MatchCampaign {
  niches: string[];
  plan: PlannedDeliverable[];
  rights: RightsTerms;
  ceiling_cents: number;
  due_date: string | null;
  today: Date;
}

export interface MatchFacts {
  niche_overlap: string[];
  platform_overlap: string[];
  ask_cents: number;
  floor_cents: number;
  within_budget: "full_price" | "flexible" | "over";
  rush: boolean;
  completed_campaigns: number;
  on_time_rate: number | null;
  first_pass_rate: number | null;
  rating_average: number | null;
  rating_count: number;
  level: CreatorLevel;
  portfolio_count: number;
  points: Record<"niche" | "platform" | "budget" | "track_record" | "portfolio" | "timing", number>;
}

export type MatchResult =
  | { eligible: true; score: number; facts: MatchFacts }
  | { eligible: false; reason: string };

/** A creator whose lowest price is this far over the brand's ceiling isn't worth showing. */
const OVER_BUDGET_TOLERANCE = 1.25;

export const SHORTLIST_SIZE = 3;

export function scoreCandidate(campaign: MatchCampaign, profile: CandidateProfile): MatchResult {
  const neededKeys = rateKeysForPlan(campaign.plan);
  const missing = neededKeys.filter((key) => !(Number(profile.rates[key]) > 0));
  if (missing.length > 0) return { eligible: false, reason: `No rate for ${missing.join(", ")}` };

  const price = creatorPrice(profile, campaign.plan, campaign.rights, {
    dueDate: campaign.due_date,
    today: campaign.today,
  });
  if (!price) return { eligible: false, reason: "Can't price this job" };
  if (price.floor_cents > campaign.ceiling_cents * OVER_BUDGET_TOLERANCE) {
    return { eligible: false, reason: "Well above the budget" };
  }

  const wantedNiches = unique(campaign.niches);
  const nicheOverlap = wantedNiches.filter((niche) => profile.niches.includes(niche));
  const niche = wantedNiches.length === 0
    ? 12
    : nicheOverlap.length === 0
      ? 0
      : Math.round(10 + (15 * nicheOverlap.length) / wantedNiches.length);

  const wantedPlatforms = platformsForPlan(campaign.plan);
  const platformOverlap = wantedPlatforms.filter((platform) => profile.platforms.includes(platform));
  const platform = wantedPlatforms.length === 0
    ? 20
    : Math.round((20 * platformOverlap.length) / wantedPlatforms.length);

  const withinBudget: MatchFacts["within_budget"] =
    price.ask_cents <= campaign.ceiling_cents ? "full_price" : price.floor_cents <= campaign.ceiling_cents ? "flexible" : "over";
  const budget = withinBudget === "full_price" ? 20 : withinBudget === "flexible" ? 12 : 2;

  const completed = Math.max(0, profile.completed_campaigns || 0);
  const ratingCount = Math.max(0, profile.rating_count || 0);
  const ratingAverage = ratingCount > 0 && profile.rating_average != null ? Number(profile.rating_average) : null;
  // New creators still get a fair start; delivering on time, first time, and
  // good reviews earn the rest.
  const trackRecord = trackRecordPoints(profile);

  const portfolio = profile.portfolio_count >= 3 ? 10 : profile.portfolio_count >= 1 ? 5 : 0;

  const days = daysUntil(campaign.due_date, campaign.today);
  const rush = days !== null && days < Math.max(1, profile.turnaround_days);
  const timing = rush ? 0 : 5;

  const score = Math.max(0, Math.min(100, niche + platform + budget + trackRecord + portfolio + timing));

  return {
    eligible: true,
    score,
    facts: {
      niche_overlap: nicheOverlap,
      platform_overlap: platformOverlap,
      ask_cents: price.ask_cents,
      floor_cents: price.floor_cents,
      within_budget: withinBudget,
      rush,
      completed_campaigns: completed,
      on_time_rate: onTimeRate(profile),
      first_pass_rate: firstPassRate(profile),
      rating_average: ratingAverage,
      rating_count: ratingCount,
      level: creatorLevel(profile),
      portfolio_count: profile.portfolio_count,
      points: { niche, platform, budget, track_record: trackRecord, portfolio, timing },
    },
  };
}

export interface RankedCandidate {
  user_id: string;
  score: number;
  facts: MatchFacts;
}

/** Best first; ties go to the lower price, then the better reviews, then the longer track record. */
export function rankCandidates(
  campaign: MatchCampaign,
  profiles: CandidateProfile[],
  options: { exclude?: Iterable<string>; limit?: number } = {},
): RankedCandidate[] {
  const excluded = new Set(options.exclude ?? []);
  const ranked: RankedCandidate[] = [];
  for (const profile of profiles) {
    if (excluded.has(profile.user_id)) continue;
    const result = scoreCandidate(campaign, profile);
    if (result.eligible) ranked.push({ user_id: profile.user_id, score: result.score, facts: result.facts });
  }
  ranked.sort(
    (a, b) =>
      b.score - a.score ||
      a.facts.ask_cents - b.facts.ask_cents ||
      weightedRating(b.facts.rating_average, b.facts.rating_count) - weightedRating(a.facts.rating_average, a.facts.rating_count) ||
      b.facts.completed_campaigns - a.facts.completed_campaigns ||
      a.user_id.localeCompare(b.user_id),
  );
  return ranked.slice(0, options.limit ?? SHORTLIST_SIZE);
}

/** Plain reasons from the facts — what the brand sees when the model can't be reached. */
export function factReasons(facts: MatchFacts, labels: { niche: (key: string) => string; platform: (key: string) => string }): string[] {
  const reasons: string[] = [];
  if (facts.niche_overlap.length > 0) {
    reasons.push(`Makes ${facts.niche_overlap.map(labels.niche).join(" and ").toLowerCase()} content`);
  }
  if (facts.platform_overlap.length > 0) {
    reasons.push(`Creates for ${facts.platform_overlap.map(labels.platform).join(", ")}`);
  }
  if (facts.within_budget === "full_price") reasons.push("Full price fits the budget");
  else if (facts.within_budget === "flexible") reasons.push("Agreed to meet the budget");
  if (facts.completed_campaigns > 0) {
    const onTime = facts.on_time_rate != null ? `, ${Math.round(facts.on_time_rate * 100)}% on time` : "";
    const rated = ratingSummary(facts.rating_average, facts.rating_count);
    reasons.push(
      `${facts.completed_campaigns} KAIZORA campaign${facts.completed_campaigns === 1 ? "" : "s"} done${onTime}${rated ? `, ${rated}` : ""}`,
    );
  } else {
    reasons.push("New to KAIZORA campaigns");
  }
  if (facts.rush) reasons.push("Due date is tighter than their usual turnaround");
  return reasons.slice(0, 4);
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values.filter(Boolean)));
}
