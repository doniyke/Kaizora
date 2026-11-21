// Charles 2026-11-12: "This has been building nonstop for 20 mins. This can't happen. It will cost
// too much." / "How can I stop it."
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const { runRemixPipeline } = await import(new URL("../lib/remix/pipeline.ts", import.meta.url).href);

/** A pipeline whose every try is weak and takes `tryMinutes` on a fake clock. */
async function run(tryMinutes: number, maxRetries = 2) {
  let clock = 0;
  const tries: number[] = [];
  const weak = { passed: false, weak: ["clothing"], results: {} };
  const result = await runRemixPipeline(
    {
      setStatus: async () => {},
      generate: async (n: number) => { tries.push(n); clock += tryMinutes * 60_000; return { outputUrl: `u${n}` }; },
      store: async (_u: string, n: number) => ({ path: `p${n}` }),
      validate: async () => weak,
      planCorrection: () => ({ strengthen: ["clothing"], reseed: true, reason: "clothing" }),
      createVersion: async () => ({ versionId: "v" }),
    },
    { maxRetries, timeBudgetMs: 8 * 60_000, now: () => clock },
  );
  return { tries: tries.length, retries: result.retriesUsed };
}

test("retries stop at the time budget: a slow try is not repeated, a fast one still gets its fixes", async () => {
  assert.deepEqual(await run(6), { tries: 1, retries: 0 }, "a 6-minute edit: no retry (it would end at 12 min)");
  assert.deepEqual(await run(3.5), { tries: 2, retries: 1 }, "3.5 min a try: one fix, then the best is shown");
  assert.deepEqual(await run(1.5), { tries: 3, retries: 2 }, "a fast Budget video keeps both fixes");
  const worker = read("../lib/remix/worker.ts");
  assert.match(worker, /export const JOB_TIME_BUDGET_MS = 8 \* 60_000;/);
  assert.match(worker, /timeBudgetMs: JOB_TIME_BUDGET_MS/);
});

test("a running job can be stopped: credits back at once, the worker quits before its next step", () => {
  const jobs = read("../lib/remix/jobs.ts");
  assert.match(jobs, /export async function stopJob\(userId: string, jobId: string\)/);
  assert.match(jobs, /\.in\("status", UNFINISHED as unknown as string\[\]\)/, "a job that just finished keeps its result");
  assert.match(jobs, /refundCreditReservation\(job\.credit_reservation_id, "remix job stopped by the creator"\)/);
  assert.match(read("../app/api/remix/jobs/[jobId]/route.ts"), /export async function DELETE/);
  const worker = read("../lib/remix/worker.ts");
  assert.match(worker, /if \(await stopped\(\)\) throw new JobStoppedError/);
  assert.match(worker, /if \(error instanceof JobStoppedError \|\| error instanceof FalCancelledError\) \{/);
  // 2026-11-21: the Stop button is gone (Davis: "remember to remove the stop button in the remix studio");
  // the worker still honours a stop (the time cap uses the same path), and the API refuses one (remixTimeCap).
  const card = read("../app/remix/studio/[projectId]/GeneratingCard.tsx");
  assert.doesNotMatch(card, /method: "DELETE"/);
});

test("a stop never wastes a finished render; a clip edit says how long it takes ('charged by Fal when nothing is rendered')", async () => {
  const e = await import(new URL("../lib/remix/videoEditRules.ts", import.meta.url).href);
  assert.equal(e.expectedEditMinutes(5), 3);
  assert.equal(e.expectedEditMinutes(15), 7);
  assert.equal(e.editingDetail(12), "Editing every frame of your 12 s clip: usually about 6 min");
  const worker = read("../lib/remix/worker.ts");
  assert.match(worker, /made\.push\(\{ path: stored\.path, validation: null \}\);/);
  assert.match(worker, /if \(keepOnStop\) await keepOnStop\(\)/);
  assert.match(worker, /What was already made is kept as a version; your credits were refunded\./);
  assert.match(read("../app/remix/studio/[projectId]/GeneratingCard.tsx"), /job\.status_detail\?\.startsWith\("Editing every frame"\)/);
  assert.match(read("../app/remix/studio/[projectId]/page.tsx"), /Kept the video that was already made\./);
});
