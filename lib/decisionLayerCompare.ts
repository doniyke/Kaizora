import type {
  DecisionLayerHistoryDetail,
  StoredReadinessAxis,
} from "@/lib/decisionLayerHistory";

/**
 * Comparing two evaluations.
 *
 * The question a creator is really asking is "did the work get better, and did
 * I fix what I was told to fix?" — so a comparison is a score delta plus an
 * honest account of which recommendations survived.
 */

export interface ScoreDelta {
  label: string;
  before: number | null;
  after: number | null;
  delta: number | null;
}

export interface RecommendationDiff {
  /** Present in the earlier evaluation, gone from the later one. */
  resolved: string[];
  /** Raised for the first time in the later evaluation. */
  added: string[];
  /** Still being raised — the ones that didn't get acted on. */
  carriedOver: string[];
}

export interface EvaluationComparison {
  earlier: DecisionLayerHistoryDetail;
  later: DecisionLayerHistoryDetail;
  daysBetween: number;
  sameContent: boolean;
  headline: ScoreDelta[];
  axes: ScoreDelta[];
  decisionChange: { before: string | null; after: string | null } | null;
  pricing: { before: string | null; after: string | null } | null;
  recommendations: RecommendationDiff;
}

function delta(before: number | null, after: number | null): number | null {
  if (before === null || after === null) return null;
  return after - before;
}

/**
 * Recommendations are free text, so "the same recommendation" is a judgement
 * call. Token overlap is the honest middle ground: it catches a reworded repeat
 * of the same fix without silently merging two different ones.
 */
function normalizeTokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((token) => token.length > 2),
  );
}

const SIMILARITY_THRESHOLD = 0.55;

function similarity(a: string, b: string): number {
  const tokensA = normalizeTokens(a);
  const tokensB = normalizeTokens(b);
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let shared = 0;
  for (const token of tokensA) {
    if (tokensB.has(token)) shared += 1;
  }

  return shared / Math.min(tokensA.size, tokensB.size);
}

function diffRecommendations(
  before: string[],
  after: string[],
): RecommendationDiff {
  const matchedAfter = new Set<number>();
  const resolved: string[] = [];
  const carriedOver: string[] = [];

  for (const earlier of before) {
    const matchIndex = after.findIndex(
      (later, index) =>
        !matchedAfter.has(index) &&
        similarity(earlier, later) >= SIMILARITY_THRESHOLD,
    );

    if (matchIndex === -1) {
      resolved.push(earlier);
    } else {
      matchedAfter.add(matchIndex);
      // Show the later wording — it's the one still standing.
      carriedOver.push(after[matchIndex]);
    }
  }

  const added = after.filter((_, index) => !matchedAfter.has(index));

  return { resolved, added, carriedOver };
}

function axisDeltas(
  before: StoredReadinessAxis[],
  after: StoredReadinessAxis[],
): ScoreDelta[] {
  const byAxis = new Map<string, ScoreDelta>();

  for (const axis of before) {
    if (!axis?.axis) continue;
    byAxis.set(axis.axis, {
      label: axis.axis,
      before: typeof axis.score === "number" ? axis.score : null,
      after: null,
      delta: null,
    });
  }

  for (const axis of after) {
    if (!axis?.axis) continue;
    const existing = byAxis.get(axis.axis);
    const score = typeof axis.score === "number" ? axis.score : null;

    if (existing) {
      existing.after = score;
      existing.delta = delta(existing.before, score);
    } else {
      // An axis only the later evaluation scored — a media pipeline change, or
      // two different media types being compared.
      byAxis.set(axis.axis, {
        label: axis.axis,
        before: null,
        after: score,
        delta: null,
      });
    }
  }

  return [...byAxis.values()];
}

/**
 * Build the comparison. Order is decided here rather than by the caller: the
 * older entry is always "before", so the arrows point the way time ran no
 * matter which card the creator selected first.
 */
export function compareEvaluations(
  a: DecisionLayerHistoryDetail,
  b: DecisionLayerHistoryDetail,
): EvaluationComparison {
  const [earlier, later] =
    new Date(a.created_at).getTime() <= new Date(b.created_at).getTime()
      ? [a, b]
      : [b, a];

  const msBetween =
    new Date(later.created_at).getTime() - new Date(earlier.created_at).getTime();

  const earlierPricing =
    earlier.evaluation?.pricingGuidance?.currentRange ??
    earlier.evaluation?.pricingGuidance?.range ??
    null;
  const laterPricing =
    later.evaluation?.pricingGuidance?.currentRange ??
    later.evaluation?.pricingGuidance?.range ??
    null;

  return {
    earlier,
    later,
    daysBetween: Math.max(0, Math.round(msBetween / 86_400_000)),
    // Same filename and media type is the usual sign of a re-run of one piece
    // of work, which is when the deltas mean the most.
    sameContent:
      earlier.media_type === later.media_type &&
      earlier.content_name.toLowerCase() === later.content_name.toLowerCase(),
    headline: [
      {
        label: "Readiness",
        before: earlier.readiness_score,
        after: later.readiness_score,
        delta: delta(earlier.readiness_score, later.readiness_score),
      },
      {
        label: "Confidence",
        before: earlier.confidence,
        after: later.confidence,
        delta: delta(earlier.confidence, later.confidence),
      },
      {
        label: "Alignment",
        before: earlier.alignment_score,
        after: later.alignment_score,
        delta: delta(earlier.alignment_score, later.alignment_score),
      },
    ],
    axes: axisDeltas(earlier.readiness_axes ?? [], later.readiness_axes ?? []),
    decisionChange:
      earlier.decision === later.decision
        ? null
        : { before: earlier.decision, after: later.decision },
    pricing:
      earlierPricing === laterPricing
        ? null
        : { before: earlierPricing, after: laterPricing },
    recommendations: diffRecommendations(
      earlier.key_recommendations ?? [],
      later.key_recommendations ?? [],
    ),
  };
}
