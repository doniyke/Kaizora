import test from "node:test";
import assert from "node:assert/strict";

const { buildScoringPrompt, normalizeScore, READINESS_AXES } = await import(
  new URL("../lib/agency/scoring.ts", import.meta.url).href
);

test("the scoring prompt names every Decision Layer axis", () => {
  const prompt = buildScoringPrompt({
    fileName: "hero.jpg",
    modality: "image",
    title: "Hero",
    description: "A sneaker on sand.",
  });
  for (const axis of READINESS_AXES) assert.ok(prompt.includes(axis));
});

test("the overall score is the mean of the axes actually scored", () => {
  const result = normalizeScore({
    axes: [
      { axis: "technical quality", score: 90, note: "Sharp." },
      { axis: "Audience Fit", score: 70, note: "" },
      { axis: "Made Up Axis", score: 100 },
      { axis: "Audience Fit", score: 10 },
      { axis: "Differentiation", score: "n/a" },
    ],
    verdict: "MONETIZE-WITH-FIXES",
    top_pain_point: "Cluttered background",
    recommendation: "Crop tighter.",
  });

  assert.equal(result.score, 80);
  assert.deepEqual(result.axes.map((axis: { axis: string }) => axis.axis), ["Technical Quality", "Audience Fit"]);
  assert.equal(result.verdict, "monetize-with-fixes");
  assert.equal(result.topPainPoint, "Cluttered background");
});

test("an unknown verdict is derived from the score", () => {
  const high = normalizeScore({ axes: [{ axis: "Creative Clarity", score: 85 }], verdict: "great" });
  assert.equal(high.verdict, "monetize-now");
  const low = normalizeScore({ axes: [{ axis: "Creative Clarity", score: 30 }] });
  assert.equal(low.verdict, "not-market-ready");
});

test("a reply with no usable axes is rejected, scores are clamped", () => {
  assert.equal(normalizeScore({ axes: [] }), null);
  assert.equal(normalizeScore({ verdict: "monetize-now" }), null);
  assert.equal(normalizeScore("nope"), null);
  assert.equal(normalizeScore({ axes: [{ axis: "Technical Quality", score: 250 }] }).score, 100);
});
