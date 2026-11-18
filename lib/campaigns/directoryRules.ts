// The creator directory: how a brand or agency searches the creator network
// and picks its own creators (Charles 2026-11-17: "browse the creator network
// based on search criteria"; "If they've worked with a specific creator and
// the work was approved and satisfactory can the agent bump them to the top";
// "a team of creators that they trust").
//
// A creator's rate card stays private: the budget filter only says whether
// their full price for one piece fits, never what it is, and never their
// lowest price (that's their agent's room to agree).
//
// Pure — the node:test suite loads this file directly.

import {
  DEFAULT_RIGHTS,
  FORMATS,
  isNiche,
  isPlatform,
  RATE_KEYS,
  type Platform,
  type RateKey,
} from "./catalog.ts";
import type { PastWork } from "./matching.ts";
import { creatorPrice, type CreatorTerms } from "./pricing.ts";
import { creatorLevel, LEVEL_ORDER, weightedRating, type CreatorLevel, type ReputationStats } from "./reputation.ts";

export const DIRECTORY_PAGE = 24;
/** How many creators an account can keep in "My creators". */
export const TEAM_MAX = 200;
export const TEAM_NOTE_MAX = 300;
/** Creators a campaign can wait to invite until its brief is approved. */
export const INVITES_MAX = 10;
/** Campaigns a creator can be invited to: before anyone is picked, and made by a creator. */
export const INVITABLE_STATUSES = ["drafting_brief", "brief_review", "matching", "choosing"] as const;

export type DirectorySort = "best" | "rating" | "campaigns" | "turnaround";

export const DIRECTORY_SORTS: Record<DirectorySort, string> = {
  best: "Best for you",
  rating: "Highest rated",
  campaigns: "Most campaigns",
  turnaround: "Fastest turnaround",
};

export const RATING_OPTIONS = [4, 4.5] as const;
export const TURNAROUND_OPTIONS = [3, 7, 14] as const;

export interface DirectoryFilters {
  q: string | null;
  niche: string | null;
  platform: Platform | null;
  /** What they make: they have a rate for it. */
  makes: RateKey | null;
  /** Their full price for one piece fits this. */
  budget_cents: number | null;
  /** This level or above. */
  level: CreatorLevel | null;
  min_rating: number | null;
  max_turnaround: number | null;
  sort: DirectorySort;
}

function isRateKey(value: unknown): value is RateKey {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(RATE_KEYS, value);
}

function positive(value: string | null, max: number): number | null {
  if (value == null || value.trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.min(number, max) : null;
}

export function parseDirectoryFilters(params: URLSearchParams): DirectoryFilters {
  const q = (params.get("q") ?? "").trim().slice(0, 80);
  const niche = params.get("niche");
  const platform = params.get("platform");
  const makes = params.get("makes");
  const level = params.get("level");
  const budget = positive(params.get("budget"), 1_000_000);
  const rating = positive(params.get("rating"), 5);
  const turnaround = positive(params.get("turnaround"), 90);
  const sort = params.get("sort");
  return {
    q: q || null,
    niche: isNiche(niche) ? niche : null,
    platform: isPlatform(platform) ? platform : null,
    makes: isRateKey(makes) ? makes : null,
    // Dollars in the query, cents inside.
    budget_cents: budget == null ? null : Math.round(budget * 100),
    level: level && (LEVEL_ORDER as string[]).includes(level) ? (level as CreatorLevel) : null,
    min_rating: rating,
    max_turnaround: turnaround == null ? null : Math.round(turnaround),
    sort: sort && sort in DIRECTORY_SORTS ? (sort as DirectorySort) : "best",
  };
}

export interface DirectoryEntry extends CreatorTerms, ReputationStats {
  user_id: string;
  headline: string | null;
  niches: string[];
  platforms: string[];
}

const SAMPLE_FORMAT: Record<RateKey, string> = Object.fromEntries(
  (Object.keys(RATE_KEYS) as RateKey[]).map((key) => [key, FORMATS.find((format) => format.rateKey === key)!.key]),
) as Record<RateKey, string>;

/** Their full price for one piece of this kind, with the usual rights (organic, a year, worldwide). */
export function onePiecePrice(entry: CreatorTerms, makes: RateKey): number | null {
  const price = creatorPrice(entry, [{ format: SAMPLE_FORMAT[makes], quantity: 1 }], DEFAULT_RIGHTS, { dueDate: null, today: new Date(0) });
  return price ? price.ask_cents : null;
}

/** Whether one piece fits the budget: of what they make, or of anything they make. */
export function fitsBudget(entry: CreatorTerms, makes: RateKey | null, budgetCents: number): boolean {
  const keys = makes ? [makes] : (Object.keys(RATE_KEYS) as RateKey[]).filter((key) => Number(entry.rates[key]) > 0);
  return keys.some((key) => {
    const price = onePiecePrice(entry, key);
    return price != null && price <= budgetCents;
  });
}

/** nameMatches: creators whose name contains the search (names live on profiles, looked up apart). */
export function matchesDirectory(entry: DirectoryEntry, filters: DirectoryFilters, nameMatches: ReadonlySet<string> = new Set()): boolean {
  if (filters.q) {
    const q = filters.q.toLowerCase();
    if (!nameMatches.has(entry.user_id) && !(entry.headline ?? "").toLowerCase().includes(q)) return false;
  }
  if (filters.niche && !entry.niches.includes(filters.niche)) return false;
  if (filters.platform && !entry.platforms.includes(filters.platform)) return false;
  if (filters.makes && !(Number(entry.rates[filters.makes]) > 0)) return false;
  if (filters.budget_cents != null && !fitsBudget(entry, filters.makes, filters.budget_cents)) return false;
  if (filters.level && LEVEL_ORDER.indexOf(creatorLevel(entry)) < LEVEL_ORDER.indexOf(filters.level)) return false;
  if (filters.min_rating != null) {
    if (!((entry.rating_count ?? 0) > 0 && Number(entry.rating_average ?? 0) >= filters.min_rating)) return false;
  }
  if (filters.max_turnaround != null && entry.turnaround_days > filters.max_turnaround) return false;
  return true;
}

/** Best for you: your creators and creators you approved first, then level, reviews, campaigns done. */
export function sortDirectory<T extends DirectoryEntry>(entries: T[], sort: DirectorySort, trusted: (id: string) => boolean): T[] {
  const rating = (entry: T) => weightedRating(entry.rating_average, entry.rating_count);
  const level = (entry: T) => LEVEL_ORDER.indexOf(creatorLevel(entry));
  const tie = (a: T, b: T) => rating(b) - rating(a) || b.completed_campaigns - a.completed_campaigns || a.user_id.localeCompare(b.user_id);
  const compare: Record<DirectorySort, (a: T, b: T) => number> = {
    best: (a, b) => Number(trusted(b.user_id)) - Number(trusted(a.user_id)) || level(b) - level(a) || tie(a, b),
    rating: (a, b) => tie(a, b),
    campaigns: (a, b) => b.completed_campaigns - a.completed_campaigns || tie(a, b),
    turnaround: (a, b) => a.turnaround_days - b.turnaround_days || tie(a, b),
  };
  return [...entries].sort(compare[sort]);
}

export interface FinishedWork {
  creator_id: string;
  campaign_name: string;
  finished_at: string | null;
  /** The brand's review, if it wrote one. */
  review: { overall: number; would_hire_again: boolean } | null;
}

/** A review that says the work was satisfactory. */
export function satisfied(review: FinishedWork["review"]): boolean {
  return review == null || (review.overall >= 4 && review.would_hire_again);
}

/**
 * Creators whose work this brand approved (every piece, campaign delivered) and was happy with: the
 * latest review it wrote of them is 4+ stars and "would hire again", or it never reviewed them.
 */
export function workedWithFrom(rows: FinishedWork[]): Map<string, PastWork> {
  const byCreator = new Map<string, FinishedWork[]>();
  for (const row of rows) byCreator.set(row.creator_id, [...(byCreator.get(row.creator_id) ?? []), row]);
  const result = new Map<string, PastWork>();
  for (const [creatorId, work] of byCreator) {
    const latestFirst = [...work].sort((a, b) => Date.parse(b.finished_at ?? "") - Date.parse(a.finished_at ?? "") || 0);
    const latestReviewed = latestFirst.find((row) => row.review != null);
    if (latestReviewed && !satisfied(latestReviewed.review)) continue;
    const happy = latestFirst.filter((row) => satisfied(row.review));
    result.set(creatorId, { campaigns: happy.length, last_campaign: happy[0]?.campaign_name ?? null });
  }
  return result;
}

/** Invited creator ids as the brand sent them: real ids, once each, never the brand itself. */
export function inviteIdsFrom(value: unknown, ownerId: string, isId: (value: unknown) => boolean): string[] {
  const ids = (Array.isArray(value) ? value : []).filter((id): id is string => isId(id) && id !== ownerId);
  return Array.from(new Set(ids)).slice(0, INVITES_MAX);
}
