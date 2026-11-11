import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const { runRemixPipeline, PermanentRemixError, retryBackoffSeconds } = await import(
  new URL("../lib/remix/pipeline.ts", import.meta.url).href
);

type Outcome = { passed: boolean; weak: string[]; results: Record<string, unknown> };

/** Fake steps: `outcomes[i]` is the validation result of attempt i. */
function fakeDeps(outcomes: Outcome[], opts: { correctable?: boolean; generateError?: Error } = {}) {
  const log: string[] = [];
  let versionInput: { path: string; attempt: number } | null = null;
  const deps = {
    setStatus: async (status: string) => void log.push(`status:${status}`),
    generate: async (attempt: number, strategy: unknown) => {
      log.push(`generate:${attempt}:${strategy ? "corrected" : "plain"}`);
      if (opts.generateError) throw opts.generateError;
      return { outputUrl: `https://out/${attempt}.png` };
    },
    store: async (_url: string, attempt: number) => ({ path: `u/${attempt}.png` }),
    validate: async (_path: string, attempt: number) => outcomes[attempt],
    planCorrection: (weak: string[]) => (opts.correctable === false ? null : { strengthen: weak }),
    createVersion: async (input: { path: string; attempt: number }) => {
      versionInput = input;
      return { versionId: "v1" };
    },
  };
  return { deps, log, version: () => versionInput };
}

const pass: Outcome = { passed: true, weak: [], results: {} };
const weak = (n: number): Outcome => ({ passed: false, weak: Array(n).fill("face"), results: {} });

test("passes first time: one attempt, no retries charged", async () => {
  const f = fakeDeps([pass]);
  const r = await runRemixPipeline(f.deps, { maxRetries: 2 });
  assert.deepEqual(r, { versionId: "v1", retriesUsed: 0, passed: true });
  assert.deepEqual(f.log.filter((l) => l.startsWith("generate")), ["generate:0:plain"]);
});

test("a weak result is corrected automatically, then passes", async () => {
  const f = fakeDeps([weak(1), pass]);
  const r = await runRemixPipeline(f.deps, { maxRetries: 2 });
  assert.equal(r.retriesUsed, 1);
  assert.equal(r.passed, true);
  assert.deepEqual(f.log.filter((l) => l.startsWith("generate")), ["generate:0:plain", "generate:1:corrected"]);
  assert.ok(f.log.includes("status:correcting"));
});

test("never retries more than the limit, then shows the best attempt", async () => {
  const f = fakeDeps([weak(3), weak(1), weak(2)]);
  const r = await runRemixPipeline(f.deps, { maxRetries: 2 });
  assert.equal(r.retriesUsed, 2);
  assert.equal(r.passed, false);
  assert.equal(f.version()?.attempt, 1, "attempt with fewest weak elements is kept");
});

test("zero retries allowed: one attempt even if weak", async () => {
  const f = fakeDeps([weak(1), pass]);
  const r = await runRemixPipeline(f.deps, { maxRetries: 0 });
  assert.equal(r.retriesUsed, 0);
  assert.equal(r.passed, false);
});

test("no supported correction: stops without retrying", async () => {
  const f = fakeDeps([weak(1), pass], { correctable: false });
  const r = await runRemixPipeline(f.deps, { maxRetries: 2 });
  assert.equal(r.retriesUsed, 0);
});

test("generation errors propagate (worker decides refund or retry)", async () => {
  const f = fakeDeps([pass], { generateError: new PermanentRemixError("not available") });
  await assert.rejects(runRemixPipeline(f.deps, { maxRetries: 2 }), PermanentRemixError);
});

test("transient-failure backoff grows and is capped", () => {
  assert.equal(retryBackoffSeconds(1), 30);
  assert.equal(retryBackoffSeconds(2), 60);
  assert.equal(retryBackoffSeconds(3), 120);
  assert.equal(retryBackoffSeconds(20), 900);
});

// ── Worker wiring (static: the worker needs a database) ─────

const worker = readFileSync(fileURLToPath(new URL("../lib/remix/worker.ts", import.meta.url)), "utf8");
const jobs = readFileSync(fileURLToPath(new URL("../lib/remix/jobs.ts", import.meta.url)), "utf8");

test("without a generator, jobs fail permanently and are refunded", () => {
  assert.match(worker, /if \(!generator\) \{\s*throw new PermanentRemixError/);
  assert.match(worker, /refundCreditReservation\(job\.credit_reservation_id, "remix job failed"\)/);
});

test("the worker runs the real consistency checks", () => {
  assert.match(worker, /validateRemixOutput\(\{/);
});

test("only credits for retries actually used are kept", () => {
  assert.match(worker, /creditsToKeep\(estimate, result\.retriesUsed\)/);
  assert.match(worker, /settleCreditReservationPartial\(job\.credit_reservation_id, keep\)/);
});

test("a duplicate request returns the same job and refunds its reservation", () => {
  assert.match(jobs, /const existing = await findJobByKey\(userId, idempotencyKey\);/);
  assert.match(jobs, /refundCreditReservation\(reservation\.reservationId, "duplicate request"\)/);
});
