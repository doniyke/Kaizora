// The matching agent's scoring: how well an open creator fits a campaign.
//
// Deterministic and explainable — every point comes from something the
// creator said about themselves or has done on KAIZORA, and the facts are
// stored with the shortlist. The model only puts the "why" into words.
//
// Out of 100: niche 25, platform 20, budget 20, track record 20 (delivery
// record and brand reviews, see reputation.ts), portfolio 10, timing 5.
//
// The brand's own choices come before the score (Charles 2026-11-17): the
// creators it invited, then the creators it trusts — its own team ("My
// creators") and creators whose work it approved before — then everyone
// else, unless the campaign is for its own creators only.
//
// Pure — the node:test suite loads this file directly.

import {
  formatUsd,
  platformsForPlan,
  RATE_KEYS,
  rateKeysForPlan,
  type PlannedDeliverable,
  type RateKey,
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
  /** The brand invited this creator. Missing on quotes made before 20261125. */
  invited?: boolean;
  /** On the brand's own team ("My creators"). */
  on_team?: boolean;
  /** The brand approved this creator's work before, and was happy with it. */
  worked_with?: PastWork | null;
}

export type MatchResult =
  | { eligible: true; score: number; facts: MatchFacts }
  | { eligible: false; reason: string; missing?: RateKey[] };

/** A creator whose lowest price is this far over the brand's ceiling isn't worth showing. */
const OVER_BUDGET_TOLERANCE = 1.25;

export const SHORTLIST_SIZE = 3;

/**
 * invited: the brand asked for this creator by name, so a price well over the budget doesn't rule
 * them out — the brand sees their lowest price and decides.
 */
export function scoreCandidate(campaign: MatchCampaign, profile: CandidateProfile, options: { invited?: boolean } = {}): MatchResult {
  const neededKeys = rateKeysForPlan(campaign.plan);
  const missing = neededKeys.filter((key) => !(Number(profile.rates[key]) > 0));
  if (missing.length > 0) return { eligible: false, reason: `No rate for ${missing.join(", ")}`, missing };

  const price = creatorPrice(profile, campaign.plan, campaign.rights, {
    dueDate: campaign.due_date,
    today: campaign.today,
  });
  if (!price) return { eligible: false, reason: "Can't price this job" };
  if (!options.invited && price.floor_cents > campaign.ceiling_cents * OVER_BUDGET_TOLERANCE) {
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
function compareRanked(a: RankedCandidate, b: RankedCandidate): number {
  return (
    b.score - a.score ||
    a.facts.ask_cents - b.facts.ask_cents ||
    weightedRating(b.facts.rating_average, b.facts.rating_count) - weightedRating(a.facts.rating_average, a.facts.rating_count) ||
    b.facts.completed_campaigns - a.facts.completed_campaigns ||
    a.user_id.localeCompare(b.user_id)
  );
}

function scoreAll(campaign: MatchCampaign, profiles: CandidateProfile[], excluded: Set<string>): RankedCandidate[] {
  const ranked: RankedCandidate[] = [];
  for (const profile of profiles) {
    if (excluded.has(profile.user_id)) continue;
    const result = scoreCandidate(campaign, profile);
    if (result.eligible) ranked.push({ user_id: profile.user_id, score: result.score, facts: result.facts });
  }
  return ranked;
}

export function rankCandidates(
  campaign: MatchCampaign,
  profiles: CandidateProfile[],
  options: { exclude?: Iterable<string>; limit?: number } = {},
): RankedCandidate[] {
  const ranked = scoreAll(campaign, profiles, new Set(options.exclude ?? []));
  ranked.sort(compareRanked);
  return ranked.slice(0, options.limit ?? SHORTLIST_SIZE);
}

// ── The brand's own creators ────────────────────────────────────────────────

/** Who the matching agent shortlists from. */
export type CreatorPool = "everyone" | "team_first" | "team_only";

export const CREATOR_POOLS: Record<CreatorPool, { label: string; hint: string }> = {
  everyone: {
    label: "Every creator",
    hint: "The best fit from every creator open to briefs. Your creators, and creators whose work you approved, come first.",
  },
  team_first: {
    label: "My creators first",
    hint: "Only your creators are shortlisted while any of them fit. Once none is left, every creator.",
  },
  team_only: {
    label: "Only my creators",
    hint: "Nobody outside your team is shortlisted.",
  },
};

export function isCreatorPool(value: unknown): value is CreatorPool {
  return value === "everyone" || value === "team_first" || value === "team_only";
}

/** Missing (before 20261125) or unknown: every creator, as before. */
export function normalizePool(value: unknown): CreatorPool {
  return isCreatorPool(value) ? value : "everyone";
}

/** Work the brand approved from this creator: delivered campaigns, and the latest one's name. */
export interface PastWork {
  campaigns: number;
  last_campaign: string | null;
}

export interface BrandTrust {
  /** Asked for by name, in the order the brand invited them. */
  invited?: string[];
  team?: Iterable<string>;
  workedWith?: Map<string, PastWork>;
}

export interface Shortlist {
  picks: RankedCandidate[];
  /** Invited creators who can't be quoted for this campaign, and why. */
  skipped: Array<{ user_id: string; reason: string; missing?: RateKey[] }>;
  /** My creators first: none of them is left, so every creator was looked at. */
  widened: boolean;
}

/**
 * The shortlist: invited creators first (all of them that can be priced), then up to `limit` in all
 * from the pool, trusted creators (team or approved work) ahead of the rest, best fit within each.
 */
export function pickShortlist(
  campaign: MatchCampaign,
  profiles: CandidateProfile[],
  options: { exclude?: Iterable<string>; pool?: CreatorPool; trust?: BrandTrust; limit?: number } = {},
): Shortlist {
  const limit = options.limit ?? SHORTLIST_SIZE;
  const excluded = new Set(options.exclude ?? []);
  const team = new Set(options.trust?.team ?? []);
  const workedWith = options.trust?.workedWith ?? new Map<string, PastWork>();
  const byId = new Map(profiles.map((profile) => [profile.user_id, profile]));
  const tag = (row: RankedCandidate, invited: boolean): RankedCandidate => ({
    ...row,
    facts: { ...row.facts, invited, on_team: team.has(row.user_id), worked_with: workedWith.get(row.user_id) ?? null },
  });

  const picks: RankedCandidate[] = [];
  const skipped: Shortlist["skipped"] = [];
  for (const id of unique(options.trust?.invited ?? [])) {
    if (excluded.has(id)) continue;
    const profile = byId.get(id);
    if (!profile) {
      skipped.push({ user_id: id, reason: "Not taking briefs right now" });
      continue;
    }
    const result = scoreCandidate(campaign, profile, { invited: true });
    if (!result.eligible) {
      skipped.push({ user_id: id, reason: result.reason, ...(result.missing ? { missing: result.missing } : {}) });
      continue;
    }
    picks.push(tag({ user_id: id, score: result.score, facts: result.facts }, true));
  }

  const room = Math.max(0, limit - picks.length);
  const taken = new Set([...excluded, ...picks.map((row) => row.user_id), ...skipped.map((row) => row.user_id)]);
  const trusted = (id: string) => (team.has(id) || workedWith.has(id) ? 1 : 0);
  const order = (rows: RankedCandidate[]) => rows.sort((a, b) => trusted(b.user_id) - trusted(a.user_id) || compareRanked(a, b));

  const pool = normalizePool(options.pool);
  let widened = false;
  let rest: RankedCandidate[];
  if (pool === "everyone") {
    rest = order(scoreAll(campaign, profiles, taken));
  } else {
    rest = order(scoreAll(campaign, profiles.filter((profile) => team.has(profile.user_id)), taken));
    if (rest.length === 0 && pool === "team_first") {
      widened = true;
      rest = order(scoreAll(campaign, profiles, taken));
    }
  }
  picks.push(...rest.slice(0, room).map((row) => tag(row, false)));
  return { picks, skipped, widened };
}

// ── When nobody fits ────────────────────────────────────────────────────────

/** Why the shortlist is empty, and the budget that would fill it. */
export type MatchGap =
  | { kind: "nobody_open"; suggested_budget_cents: null }
  | { kind: "over_budget"; creators: number; suggested_budget_cents: number }
  | { kind: "no_rate"; creators: number; missing: RateKey[]; suggested_budget_cents: null }
  | { kind: "all_asked"; suggested_budget_cents: null }
  /** Someone fits by now (they opened to briefs, or the budget went up): look again. */
  | { kind: "fits_now"; suggested_budget_cents: null };

/**
 * The true reason nobody was shortlisted. "A bigger budget or wider niches find more" was said every time,
 * also when no creator was open to briefs at all and neither could help (Charles 2026-11-30: "How do we work
 * around this"). Niches never rule anyone out; only a missing rate or the price does.
 */
export function matchGap(
  campaign: MatchCampaign,
  profiles: CandidateProfile[],
  options: { exclude?: Iterable<string>; pool?: CreatorPool; team?: Iterable<string> } = {},
): MatchGap {
  const team = new Set(options.team ?? []);
  const asked = new Set(options.exclude ?? []);
  const reachable = normalizePool(options.pool) === "team_only" ? profiles.filter((p) => team.has(p.user_id)) : profiles;
  if (reachable.length === 0) return { kind: "nobody_open", suggested_budget_cents: null };
  const left = reachable.filter((p) => !asked.has(p.user_id));
  if (left.length === 0) return { kind: "all_asked", suggested_budget_cents: null };

  // Priced as if invited, so a price far over the budget is known instead of ruled out.
  const floors: number[] = [];
  const missing = new Map<RateKey, number>();
  for (const profile of left) {
    const result = scoreCandidate(campaign, profile, { invited: true });
    if (result.eligible) floors.push(result.facts.floor_cents);
    else for (const key of result.missing ?? []) missing.set(key, (missing.get(key) ?? 0) + 1);
  }
  if (floors.length > 0) {
    const lowest = Math.min(...floors);
    if (lowest <= campaign.ceiling_cents * OVER_BUDGET_TOLERANCE) return { kind: "fits_now", suggested_budget_cents: null };
    return { kind: "over_budget", creators: floors.length, suggested_budget_cents: lowest };
  }
  return {
    kind: "no_rate",
    creators: left.length,
    missing: [...missing].sort((a, b) => b[1] - a[1]).map(([key]) => key),
    suggested_budget_cents: null,
  };
}

/** The reason in the brand's words. */
export function gapMessage(gap: MatchGap, options: { pool?: CreatorPool; budget_cents: number }): string {
  const yours = normalizePool(options.pool) === "team_only";
  switch (gap.kind) {
    case "nobody_open":
      return yours ? "None of your own creators is open to briefs right now." : "No creator is open to briefs right now.";
    case "all_asked":
      return `Every ${yours ? "one of your creators" : "creator"} who could make this was already asked.`;
    case "fits_now":
      return "A creator who fits is open to briefs now.";
    case "over_budget":
      return `${gap.creators === 1 ? "One creator" : `${gap.creators} creators`} could make this, but the lowest price is ${formatUsd(gap.suggested_budget_cents)} and your budget is ${formatUsd(options.budget_cents)}.`;
    case "no_rate": {
      const kinds = gap.missing.map((key) => RATE_KEYS[key].label.toLowerCase()).join(" or ");
      const who = yours ? "of your creators " : "";
      return kinds
        ? `None ${who}${yours ? "" : "of the creators "}open to briefs offers ${kinds} work yet, and this brief needs it.`
        : `None ${who}${yours ? "" : "of the creators "}open to briefs can price this job.`;
    }
  }
}

/** Why the brand's own choice put this creator on the shortlist, first in the reasons. */
export function trustReasons(facts: MatchFacts): string[] {
  const reasons: string[] = [];
  if (facts.invited) reasons.push("You invited them");
  else if (facts.on_team) reasons.push("One of your creators");
  if (facts.worked_with) {
    const more = facts.worked_with.campaigns > 1 ? ` and ${facts.worked_with.campaigns - 1} more` : "";
    reasons.push(
      facts.worked_with.last_campaign
        ? `You approved their work on ${facts.worked_with.last_campaign}${more}`
        : "You approved their work before",
    );
  }
  return reasons;
}

/** Plain reasons from the facts — what the brand sees when the model can't be reached. */
export function factReasons(facts: MatchFacts, labels: { niche: (key: string) => string; platform: (key: string) => string }): string[] {
  const reasons: string[] = trustReasons(facts);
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
  return reasons.slice(0, 4 + trustReasons(facts).length);
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values.filter(Boolean)));
}
