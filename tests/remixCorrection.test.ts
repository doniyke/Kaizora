import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const { planCorrection } = await import(new URL("../lib/remix/correction.ts", import.meta.url).href);
const { runRemixPipeline } = await import(new URL("../lib/remix/pipeline.ts", import.meta.url).href);
const { buildRemixPrompt } = await import(new URL("../lib/remix/promptBuilder.ts", import.meta.url).href);
const { blueprintInputSchema, buildBlueprint } = await import(new URL("../lib/remix/blueprintRules.ts", import.meta.url).href);
const { creditsToKeep, estimateRemixCredits } = await import(new URL("../lib/remix/billingRules.ts", import.meta.url).href);

test("plans a fix for weak kept elements, with a readable reason", () => {
  assert.deepEqual(planCorrection(["face", "hair"], ["face", "hair", "clothing"]), {
    strengthen: ["face", "hair"],
    reseed: true,
    reason: "face, hair",
  });
});

test("ignores weak elements the creator did not ask to keep, and duplicates", () => {
  assert.equal(planCorrection(["background"], ["face"]), null);
  assert.deepEqual(planCorrection(["face", "face", "bogus"], ["face"])?.strengthen, ["face"]);
  assert.equal(planCorrection([], ["face"]), null);
});

// ── End to end (pure): weak face → corrected retry → pass → fair charge ──

const character = { id: "a", role: "character", position: 0, media_type: "image", dna_status: "ready",
  dna: { subject: "woman", identity: { face: "oval face" } } };

test("a weak face is retried with emphasis, then charged for one retry", async () => {
  const built = buildBlueprint(
    blueprintInputSchema.parse({ keep: ["face", "clothing"], change: { location: "Tokyo" } }),
    [character],
  );
  assert.equal(built.ok, true);
  const blueprint = built.blueprint;
  const prompts: string[] = [];
  const statuses: string[] = [];
  const verdicts = [
    { passed: false, weak: ["face"], results: {} },
    { passed: true, weak: [], results: {} },
  ];

  const result = await runRemixPipeline(
    {
      setStatus: async (_s: string, detail: string) => void statuses.push(detail),
      generate: async (_attempt: number, strategy: { strengthen?: string[] } | null) => {
        prompts.push(buildRemixPrompt(blueprint, [character], strategy));
        return { outputUrl: "x" };
      },
      store: async (_u: string, attempt: number) => ({ path: `p${attempt}` }),
      validate: async (_p: string, attempt: number) => verdicts[attempt],
      planCorrection: (weak: string[]) => planCorrection(weak, Object.keys(blueprint.preserve)),
      createVersion: async () => ({ versionId: "v" }),
    },
    { maxRetries: 2 },
  );

  assert.equal(result.retriesUsed, 1);
  assert.doesNotMatch(prompts[0], /previous attempt did not preserve/);
  assert.match(prompts[1], /previous attempt did not preserve the face and facial features of the person \(image 1\)/);
  assert.ok(statuses.includes("Improving face (retry 1 of 2)"));

  const estimate = estimateRemixCredits(20, { mode: "reserve_refund", maxRetries: 2, retryCostPercent: 100 });
  assert.equal(creditsToKeep(estimate, result.retriesUsed), 40, "base + one retry, the second retry refunded");
});

test("the worker uses the planner and records each retry's strategy", () => {
  const worker = readFileSync(fileURLToPath(new URL("../lib/remix/worker.ts", import.meta.url)), "utf8");
  assert.match(worker, /planCorrection\(editing \? editRetryElements\(weak\) : weak, Object\.keys\(blueprint\.preserve \|\| \{\}\)\)/);
  assert.match(worker, /\{ attempt: attempt \+ 1, correction: strategy \}/);
});

test("a clear motion glitch gets a fresh take; small softness is only shown", async () => {
  const c = await import(new URL("../lib/remix/correction.ts", import.meta.url).href);
  assert.equal(c.glitchCorrection({ motion_stability: { verdict: "weak", score: 50 } })?.reason, "motion glitches");
  assert.equal(c.glitchCorrection({ motion_stability: { verdict: "weak", score: 75 } }), null, "softness: shown, not retried");
  assert.equal(c.glitchCorrection({ motion_stability: { verdict: "pass", score: 97 } }), null);
  assert.equal(c.glitchCorrection(null), null);
  const w = readFileSync(fileURLToPath(new URL("../lib/remix/worker.ts", import.meta.url)), "utf8");
  assert.match(w, /\?\?\s*\(blueprint\.output\.type === "video" \? glitchCorrection\(validation\?\.results\) : null\)/);
});
