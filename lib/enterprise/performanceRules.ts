// Creative performance: comparing posts and creative variants on what the platforms report. Pure.
//
// No imports from "@/…" here — the node:test suite loads this file directly.

export interface Metrics {
  views?: number | null;
  likes?: number | null;
  comments?: number | null;
  shares?: number | null;
  saves?: number | null;
}

/** Likes, comments, shares and saves together. */
export function interactions(m: Metrics | null | undefined): number {
  if (!m) return 0;
  return (m.likes ?? 0) + (m.comments ?? 0) + (m.shares ?? 0) + (m.saves ?? 0);
}

/** Interactions per view, as a percentage with one decimal; null without views. */
export function engagementRate(m: Metrics | null | undefined): number | null {
  if (!m?.views) return null;
  return Math.round((interactions(m) / m.views) * 1000) / 10;
}

export type TestMetric = "decision_layer" | "views" | "engagement";

/** The number a creative test ranks a variant by; null when it isn't known yet. */
export function variantValue(metric: TestMetric, data: { score?: number | null; metrics?: Metrics | null }): number | null {
  if (metric === "decision_layer") return data.score ?? null;
  if (metric === "views") return data.metrics?.views ?? null;
  return engagementRate(data.metrics);
}

/**
 * The leading variant, and whether the lead is clear: every variant has a number, and the best is at least
 * 10% ahead of the next (a near tie isn't a winner yet).
 */
export function leader<T extends { id: string; value: number | null }>(variants: readonly T[]): { leader: T | null; clear: boolean } {
  const known = variants.filter((v) => v.value !== null).sort((a, b) => (b.value as number) - (a.value as number));
  if (known.length === 0) return { leader: null, clear: false };
  const [first, second] = known;
  const allKnown = known.length === variants.length && variants.length >= 2;
  const ahead = !second || (first.value as number) >= (second.value as number) * 1.1;
  return { leader: first, clear: allKnown && ahead && (first.value as number) > 0 };
}

/** What the brief agent hears about past posts for this brand: the best few, as plain lines. */
export function performanceLines(
  posts: ReadonlyArray<{ platform: string; format?: string | null; caption: string | null; metrics: Metrics | null; posted_at: string | null }>,
  max = 3,
): string[] {
  return posts
    .filter((p) => p.metrics && (p.metrics.views || interactions(p.metrics)))
    .sort((a, b) => (engagementRate(b.metrics) ?? 0) - (engagementRate(a.metrics) ?? 0) || (b.metrics?.views ?? 0) - (a.metrics?.views ?? 0))
    .slice(0, max)
    .map((p) => {
      const rate = engagementRate(p.metrics);
      const caption = (p.caption ?? "").replace(/\s+/g, " ").trim().slice(0, 140);
      return `${p.platform}${p.format ? ` ${p.format}` : ""}: ${p.metrics?.views ?? "?"} views${rate !== null ? `, ${rate}% engagement` : ""}${caption ? `; caption "${caption}"` : ""}`;
    });
}
