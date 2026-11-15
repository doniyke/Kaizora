// Several versions per request, at no extra price: every try the job already
// made is kept when it passed every check, the best one is shown (saved last,
// so it is the newest), and a weak or broken try is never a version.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const pipe = await import(new URL("../lib/remix/pipeline.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const outcome = (weak: string[], scores: number[]) => ({
  passed: weak.length === 0,
  weak,
  results: Object.fromEntries(scores.map((s, i) => [`e${i}`, { verdict: "pass", score: s }])),
});

function run(outcomes: ReturnType<typeof outcome>[]) {
  const saved: Array<{ attempt: number; best: boolean }> = [];
  let i = 0;
  return pipe
    .runRemixPipeline(
      {
        setStatus: async () => {},
        generate: async () => ({ outputUrl: "u" }),
        store: async (_: string, attempt: number) => ({ path: `p${attempt}` }),
        validate: async () => outcomes[i++],
        // Always retry while tries remain, to see every try's fate.
        planCorrection: () => ({ reason: "x" }),
        createVersion: async (v: { attempt: number; best: boolean }) => {
          saved.push({ attempt: v.attempt, best: v.best });
          return { versionId: `v${v.attempt}` };
        },
      },
      { maxRetries: outcomes.length - 1 },
    )
    .then((r: { versionId: string }) => ({ r, saved }));
}

test("weak tries are never versions; the best is saved last and shown", async () => {
  const { r, saved } = await run([outcome(["face"], [60]), outcome(["face"], [70]), outcome(["face"], [65])]);
  assert.deepEqual(saved, [{ attempt: 1, best: true }], "only the best of three weak tries");
  assert.equal(r.versionId, "v1");
});

test("the first try that passes ends the job: one good version, no retry spent", async () => {
  const one = await run([outcome([], [95])]);
  assert.deepEqual(one.saved, [{ attempt: 0, best: true }]);
});

test("ties on weak elements go to the higher overall rating", () => {
  assert.equal(pipe.isBetterAttempt(outcome(["a"], [80]), outcome(["b"], [70])), true);
  assert.equal(pipe.isBetterAttempt(outcome(["a"], [70]), outcome(["b"], [80])), false);
  assert.equal(pipe.isBetterAttempt(outcome([], [60]), outcome(["b"], [99])), true, "fewer weak elements wins first");
});

test("the job's result is its newest version; extra tries never fail the job", () => {
  assert.match(read("../lib/remix/pipeline.ts"), /\.filter\(\(a\) => a !== shown && a\.validation\.passed\)/);
  assert.match(read("../lib/remix/jobs.ts"), /\.eq\("job_id", job\.id\)\s*\/\/[^\n]*\n\s*\.order\("created_at", \{ ascending: false \}\)\s*\.limit\(1\)/);
  assert.match(read("../lib/remix/worker.ts"), /if \(!best\) return \{ versionId: data\?\.id \?\? "" \};/);
});

test("images are made two at a time; both good ones are kept, the better one shown", async () => {
  const saved: Array<{ attempt: number; best: boolean }> = [];
  const results = [outcome([], [90]), outcome([], [97])];
  const r = await pipe.runRemixPipeline(
    {
      setStatus: async () => {},
      generate: async () => ({ outputUrl: "u" }),
      store: async (_: string, t: number) => ({ path: `p${t}` }),
      validate: async (path: string) => results[Number(path.slice(1))],
      planCorrection: () => null,
      createVersion: async (v: { attempt: number; best: boolean }) => (saved.push({ attempt: v.attempt, best: v.best }), { versionId: `v${v.attempt}` }),
    },
    { maxRetries: 2, candidates: 2 },
  );
  assert.deepEqual(saved, [{ attempt: 0, best: false }, { attempt: 1, best: true }]);
  assert.equal(r.versionId, "v1");
  assert.equal(r.retriesUsed, 0, "one round: no retry charged");
});

test("the price covers every version; videos are made once", async () => {
  const cand = await import(new URL("../lib/remix/candidateRules.ts", import.meta.url).href);
  assert.equal(cand.candidateCount({ type: "image" }), 2);
  assert.equal(cand.candidateCount({ type: "video" }), 1);
  assert.equal(cand.candidateCount({ type: "audio" }), 1);
  const b = read("../lib/remix/blueprints.ts");
  // Reference-video seconds are part of the price of each version (referenceVideoPricing.ts).
  assert.match(b, /estimateRemixCredits\(\(cost \+ referenceVideoCredits\) \* candidates, settings\),\s+candidates,/);
  assert.match(read("../lib/remix/worker.ts"), /candidates: \(estimate as \{ candidates\?: number \}\)\.candidates \?\? 1/);
});

test("an untitled project is named after its first request", async () => {
  const l = await import(new URL("../lib/remix/versionLabel.ts", import.meta.url).href);
  assert.equal(l.autoProjectTitle("Motion swap on video #1: replace the woman with the man from reference #2 in his apron"), "Replace the woman with the man");
  assert.equal(l.autoProjectTitle("Make a rooftop ad."), "Rooftop ad");
  assert.equal(l.autoProjectTitle(""), null);
  assert.match(read("../lib/remix/worker.ts"), /\.update\(\{ title \}\)\.eq\("id", job\.project_id\)\.eq\("title", DEFAULT_PROJECT_TITLE\)/, "a chosen name is never replaced");
});

test("a big set never stalls: when a job ends, the worker starts the next queued one", () => {
  const w = read("../lib/remix/worker.ts");
  assert.match(w, /const DRAIN_MS = 15 \* 60 \* 1000;/);
  assert.match(w, /while \(running\.length\) \{\s*await Promise\.race\(running\)/);
  assert.match(w, /activeJobs < MAX_ACTIVE_JOBS\) \{\s*if \(!\(await claimOne\(\)\)\) break;/);
});
