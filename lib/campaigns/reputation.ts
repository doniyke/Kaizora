// A creator's reputation: what a brand can trust before hiring them.
//
// Two kinds of evidence, kept apart so neither can stand in for the other:
//   - measured: what KAIZORA saw on paid, delivered campaigns — campaigns
//     done, delivered on time, deliverables approved without the brand asking
//     for changes;
//   - rated: what brands said afterwards — overall, quality, communication,
//     following the brief, and whether they'd hire the creator again.
//
// Only the brand that paid for and approved a delivery can review it, once
// per campaign, so a review can't be bought or written by a stranger. Ratings
// are weighted toward a neutral prior until there are enough of them, so one
// 5-star review doesn't outrank forty 4.8s, and the level rules are published
// so creators know exactly what moves them up.
//
// Pure — the node:test suite loads this file directly.

export const REVIEW_ASPECTS = {
  quality: { label: "Quality of the work" },
  communication: { label: "Communication" },
  brief_fit: { label: "Followed the brief" },
} as const;

export type ReviewAspect = keyof typeof REVIEW_ASPECTS;

export const REVIEW_COMMENT_MAX = 1000;
export const REVIEW_REPLY_MAX = 600;

export interface ReviewInput {
  overall: number;
  quality: number;
  communication: number;
  brief_fit: number;
  would_hire_again: boolean;
  comment: string | null;
  show_brand: boolean;
}

function stars(value: unknown): number | null {
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 && number <= 5 ? number : null;
}

/** A review as the brand sent it, checked. */
export function normalizeReview(
  body: Record<string, unknown>,
): { ok: true; review: ReviewInput } | { ok: false; error: string } {
  const overall = stars(body.overall);
  if (overall === null) return { ok: false, error: "Give an overall rating from 1 to 5 stars." };
  const aspects = {} as Record<ReviewAspect, number>;
  for (const key of Object.keys(REVIEW_ASPECTS) as ReviewAspect[]) {
    const value = stars(body[key]);
    if (value === null) return { ok: false, error: `Rate "${REVIEW_ASPECTS[key].label}" from 1 to 5 stars.` };
    aspects[key] = value;
  }
  if (typeof body.would_hire_again !== "boolean") {
    return { ok: false, error: "Say whether you'd hire them again." };
  }
  const comment = typeof body.comment === "string" ? body.comment.trim().slice(0, REVIEW_COMMENT_MAX) : "";
  return {
    ok: true,
    review: {
      overall,
      ...aspects,
      would_hire_again: body.would_hire_again,
      comment: comment || null,
      show_brand: body.show_brand !== false,
    },
  };
}

export interface ReputationStats {
  completed_campaigns: number;
  on_time_campaigns: number;
  deliverables_delivered?: number;
  deliverables_first_pass?: number;
  rating_count?: number;
  rating_average?: number | null;
  hire_again_count?: number;
}

function share(part: number | undefined, whole: number | undefined): number | null {
  const total = Math.max(0, whole ?? 0);
  if (total === 0) return null;
  return Math.min(1, Math.max(0, part ?? 0) / total);
}

export function onTimeRate(stats: ReputationStats): number | null {
  return share(stats.on_time_campaigns, stats.completed_campaigns);
}

/** Deliverables the brand approved without asking for changes. */
export function firstPassRate(stats: ReputationStats): number | null {
  return share(stats.deliverables_first_pass, stats.deliverables_delivered);
}

export function hireAgainRate(stats: ReputationStats): number | null {
  return share(stats.hire_again_count, stats.rating_count);
}

/** Until a creator has a few reviews, their average is pulled toward this. */
export const RATING_PRIOR = { mean: 4, weight: 3 };

/** The average used for ranking: real reviews, weighted against the prior. */
export function weightedRating(average: number | null | undefined, count: number | null | undefined): number {
  const n = Math.max(0, count ?? 0);
  if (n === 0 || average == null || !Number.isFinite(Number(average))) return RATING_PRIOR.mean;
  return (RATING_PRIOR.mean * RATING_PRIOR.weight + Number(average) * n) / (RATING_PRIOR.weight + n);
}

export type CreatorLevel = "new" | "rising" | "proven" | "top_rated";

export const CREATOR_LEVELS: Record<CreatorLevel, { label: string; rule: string }> = {
  new: { label: "New", rule: "No KAIZORA campaigns delivered yet." },
  rising: { label: "Rising", rule: "At least one KAIZORA campaign delivered." },
  proven: {
    label: "Proven",
    rule: "5+ campaigns delivered, 85%+ on time, and 4.5+ stars from at least 3 brand reviews.",
  },
  top_rated: {
    label: "Top rated",
    rule: "15+ campaigns delivered, 95%+ on time, 4.8+ stars from at least 10 brand reviews, and 90%+ of brands would hire again.",
  },
};

export const LEVEL_ORDER: CreatorLevel[] = ["new", "rising", "proven", "top_rated"];

export function creatorLevel(stats: ReputationStats): CreatorLevel {
  const completed = Math.max(0, stats.completed_campaigns ?? 0);
  if (completed === 0) return "new";
  const onTime = onTimeRate(stats) ?? 0;
  const reviews = Math.max(0, stats.rating_count ?? 0);
  const average = Number(stats.rating_average ?? 0);
  const hireAgain = hireAgainRate(stats) ?? 0;
  if (completed >= 15 && onTime >= 0.95 && reviews >= 10 && average >= 4.8 && hireAgain >= 0.9) return "top_rated";
  if (completed >= 5 && onTime >= 0.85 && reviews >= 3 && average >= 4.5) return "proven";
  return "rising";
}

/** The matching agent's track-record points out of TRACK_RECORD_MAX. */
export const TRACK_RECORD_MAX = 20;
/** Someone with no campaigns yet: a fair start, below a solid record. */
export const NEW_CREATOR_POINTS = 8;

export function trackRecordPoints(stats: ReputationStats): number {
  if (Math.max(0, stats.completed_campaigns ?? 0) === 0) return NEW_CREATOR_POINTS;
  const onTime = onTimeRate(stats) ?? 0;
  const delivery = 0.6 * onTime + 0.4 * (firstPassRate(stats) ?? onTime);
  // 3 stars or fewer earns nothing here, 5 earns it all; no reviews sits halfway.
  const rated = (Math.min(5, Math.max(3, weightedRating(stats.rating_average, stats.rating_count))) - 3) / 2;
  return Math.max(0, Math.min(TRACK_RECORD_MAX, Math.round(6 + 7 * delivery + 7 * rated)));
}

/** "4.8 from 12 reviews" — or null when nobody has reviewed yet. */
export function ratingSummary(average: number | null | undefined, count: number | null | undefined): string | null {
  const n = Math.max(0, count ?? 0);
  if (n === 0 || average == null) return null;
  return `${Number(average).toFixed(1)}★ from ${n} review${n === 1 ? "" : "s"}`;
}
