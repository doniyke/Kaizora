import test from "node:test";
import assert from "node:assert/strict";

const { factReasons, rankCandidates, scoreCandidate } = await import(
  new URL("../lib/campaigns/matching.ts", import.meta.url).href
);
const { DEFAULT_RIGHTS, NICHES, PLATFORMS, normalizePlan } = await import(
  new URL("../lib/campaigns/catalog.ts", import.meta.url).href
);

const TODAY = new Date("2026-10-24T12:00:00Z");
const CAMPAIGN = {
  niches: ["skincare", "beauty"],
  plan: normalizePlan([{ format: "instagram_reel", quantity: 2 }, { format: "tiktok_video", quantity: 1 }]),
  rights: { ...DEFAULT_RIGHTS, term_months: 3 },
  ceiling_cents: 100_000,
  due_date: "2026-12-01",
  today: TODAY,
};

function creator(overrides: Record<string, unknown> = {}) {
  return {
    user_id: "c1",
    niches: ["skincare"],
    platforms: ["instagram", "tiktok"],
    formats: ["video"],
    rates: { short_video: 25_000 },
    minimum_cents: 0,
    flexibility_percent: 10,
    turnaround_days: 7,
    agent_can_accept: true,
    completed_campaigns: 0,
    on_time_campaigns: 0,
    portfolio_count: 3,
    ...overrides,
  };
}

test("a creator without a rate for what's needed isn't eligible", () => {
  const result = scoreCandidate(CAMPAIGN, creator({ rates: { photo: 10_000 } }));
  assert.equal(result.eligible, false);
});

test("a creator far above the budget isn't shown", () => {
  const result = scoreCandidate(CAMPAIGN, creator({ rates: { short_video: 80_000 }, flexibility_percent: 0 }));
  assert.equal(result.eligible, false);
});

test("fit, budget and track record all count", () => {
  const strong = scoreCandidate(CAMPAIGN, creator({ niches: ["skincare", "beauty"], completed_campaigns: 4, on_time_campaigns: 4 }));
  const weak = scoreCandidate(CAMPAIGN, creator({ niches: ["gaming"], platforms: ["youtube"], portfolio_count: 0 }));
  assert.equal(strong.eligible, true);
  assert.equal(weak.eligible, true);
  assert.ok(strong.score > weak.score);
  assert.equal(strong.score, 100);
  assert.equal(strong.facts.within_budget, "full_price");
});

test("the shortlist is the best three, cheaper first on a tie, excluding who was asked before", () => {
  const ranked = rankCandidates(
    CAMPAIGN,
    [
      creator({ user_id: "a", rates: { short_video: 30_000 } }),
      creator({ user_id: "b", rates: { short_video: 20_000 } }),
      creator({ user_id: "c", niches: [] }),
      creator({ user_id: "d" }),
      creator({ user_id: "e" }),
    ],
    { exclude: ["d"] },
  );
  assert.deepEqual(ranked.map((row: { user_id: string }) => row.user_id), ["b", "e", "a"]);
});

test("plain reasons read from the facts", () => {
  const result = scoreCandidate(CAMPAIGN, creator({ completed_campaigns: 2, on_time_campaigns: 1 }));
  assert.equal(result.eligible, true);
  const reasons = factReasons(result.facts, {
    niche: (key: string) => NICHES[key],
    platform: (key: string) => PLATFORMS[key].label,
  });
  assert.deepEqual(reasons, [
    "Makes skincare content",
    "Creates for Instagram, TikTok",
    "Full price fits the budget",
    "2 KAIZORA campaigns done, 50% on time",
  ]);
});
