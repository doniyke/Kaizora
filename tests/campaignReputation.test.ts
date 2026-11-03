import test from "node:test";
import assert from "node:assert/strict";

const {
  creatorLevel,
  firstPassRate,
  hireAgainRate,
  normalizeReview,
  onTimeRate,
  ratingSummary,
  trackRecordPoints,
  weightedRating,
  NEW_CREATOR_POINTS,
  TRACK_RECORD_MAX,
} = await import(new URL("../lib/campaigns/reputation.ts", import.meta.url).href);

const REVIEW = { overall: 5, quality: 4, communication: 5, brief_fit: 4, would_hire_again: true, comment: "  Great work.  " };

test("a complete review is accepted and tidied", () => {
  const result = normalizeReview(REVIEW);
  assert.equal(result.ok, true);
  assert.deepEqual(result.review, { ...REVIEW, comment: "Great work.", show_brand: true });
});

test("the brand can choose not to be named", () => {
  assert.equal(normalizeReview({ ...REVIEW, show_brand: false }).review.show_brand, false);
});

test("every rating must be a whole number of stars from 1 to 5", () => {
  for (const bad of [0, 6, 4.5, "five", null]) {
    assert.equal(normalizeReview({ ...REVIEW, overall: bad }).ok, false);
    assert.equal(normalizeReview({ ...REVIEW, brief_fit: bad }).ok, false);
  }
  assert.equal(normalizeReview({ ...REVIEW, overall: "4" }).ok, true);
});

test("would-hire-again has to be answered", () => {
  const unanswered: Record<string, unknown> = { ...REVIEW };
  delete unanswered.would_hire_again;
  assert.equal(normalizeReview(unanswered).ok, false);
});

test("an empty comment is stored as none, a long one is cut", () => {
  assert.equal(normalizeReview({ ...REVIEW, comment: "   " }).review.comment, null);
  assert.equal(normalizeReview({ ...REVIEW, comment: "x".repeat(2000) }).review.comment.length, 1000);
});

test("rates are shares of what was delivered, and none without data", () => {
  const stats = {
    completed_campaigns: 4,
    on_time_campaigns: 3,
    deliverables_delivered: 10,
    deliverables_first_pass: 8,
    rating_count: 5,
    hire_again_count: 4,
  };
  assert.equal(onTimeRate(stats), 0.75);
  assert.equal(firstPassRate(stats), 0.8);
  assert.equal(hireAgainRate(stats), 0.8);
  assert.equal(onTimeRate({ completed_campaigns: 0, on_time_campaigns: 0 }), null);
  assert.equal(firstPassRate({ completed_campaigns: 1, on_time_campaigns: 1 }), null);
});

test("one 5-star review doesn't outrank forty 4.8s", () => {
  assert.equal(weightedRating(null, 0), 4);
  assert.ok(weightedRating(5, 1) < weightedRating(4.8, 40));
  assert.ok(weightedRating(4.8, 40) > 4.7);
});

test("levels follow the published rules", () => {
  assert.equal(creatorLevel({ completed_campaigns: 0, on_time_campaigns: 0 }), "new");
  assert.equal(creatorLevel({ completed_campaigns: 1, on_time_campaigns: 0 }), "rising");
  const proven = { completed_campaigns: 5, on_time_campaigns: 5, rating_count: 3, rating_average: 4.6, hire_again_count: 2 };
  assert.equal(creatorLevel(proven), "proven");
  // Not enough reviews yet, however good the record.
  assert.equal(creatorLevel({ ...proven, rating_count: 2 }), "rising");
  // Late too often.
  assert.equal(creatorLevel({ ...proven, on_time_campaigns: 4 }), "rising");
  const top = { completed_campaigns: 15, on_time_campaigns: 15, rating_count: 10, rating_average: 4.9, hire_again_count: 9 };
  assert.equal(creatorLevel(top), "top_rated");
  assert.equal(creatorLevel({ ...top, hire_again_count: 8 }), "proven");
});

test("track record points: a fair start, the full amount for a spotless record", () => {
  assert.equal(trackRecordPoints({ completed_campaigns: 0, on_time_campaigns: 0 }), NEW_CREATOR_POINTS);
  const spotless = {
    completed_campaigns: 30,
    on_time_campaigns: 30,
    deliverables_delivered: 60,
    deliverables_first_pass: 60,
    rating_count: 30,
    rating_average: 5,
  };
  assert.equal(trackRecordPoints(spotless), TRACK_RECORD_MAX);
  const poor = { completed_campaigns: 4, on_time_campaigns: 0, deliverables_delivered: 4, deliverables_first_pass: 0, rating_count: 4, rating_average: 2 };
  assert.equal(trackRecordPoints(poor), 6);
});

test("rating summary reads naturally, and is absent without reviews", () => {
  assert.equal(ratingSummary(4.86, 12), "4.9★ from 12 reviews");
  assert.equal(ratingSummary(5, 1), "5.0★ from 1 review");
  assert.equal(ratingSummary(null, 0), null);
});
