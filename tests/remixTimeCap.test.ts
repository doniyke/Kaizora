// Charles 2026-11-15: "For production we will remove the stop button. We will also cap at 20 or 30
// minutes so the user can wait on their generation." A generation runs at most 30 minutes from its
// first start; then the fal request is cancelled, nothing new is sent, and the credits come back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const run = await import(new URL("../lib/remix/falRun.ts", import.meta.url).href);
const cap = await import(new URL("../lib/remix/timeCapRules.ts", import.meta.url).href);
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

/** A fal queue that stays IN_PROGRESS until `doneAfter` polls, on a clock moved by sleep(). */
function fakeFal(doneAfter = Infinity) {
  const calls = { submit: 0, status: 0, cancel: 0, cancelled: [] as string[] };
  let clock = 0;
  const queue = {
    async submit() {
      calls.submit += 1;
      return { request_id: `req-${calls.submit}` };
    },
    async status() {
      calls.status += 1;
      return { status: calls.status >= doneAfter ? "COMPLETED" : "IN_PROGRESS" };
    },
    async result() {
      return { data: { video: { url: "https://v" } } };
    },
    async cancel(_endpoint: string, options: { requestId: string }) {
      calls.cancel += 1;
      calls.cancelled.push(options.requestId);
      return {};
    },
  };
  const runner = run.createFalRunner(queue, {
    pollMs: 60_000,
    lostContactMs: 5 * 60_000,
    maxWaitMs: 60 * 60_000,
    stopCheckMs: 0,
    sleep: async (ms: number) => {
      clock += ms;
    },
    now: () => clock,
  });
  return { runner, calls, setClock: (ms: number) => (clock = ms) };
}

test("30 minutes from the first start; time in the queue doesn't count", () => {
  assert.equal(cap.JOB_MAX_MINUTES, 30);
  assert.equal(cap.jobDeadline(null, 1_000), 1_000 + 30 * 60_000, "first run: from now");
  assert.equal(cap.jobDeadline(500, 9_000_000), 500 + 30 * 60_000, "a re-run keeps the first start");
});

test("a request still running at the limit is cancelled, and the wait ends there", async () => {
  const { runner, calls } = fakeFal();
  await assert.rejects(runner("fal-ai/wan/v2.7/reference-to-video", {}, "0:clip", { deadline: 30 * 60_000 }), (error: unknown) => {
    assert.ok(error instanceof run.FalTimeCapError);
    assert.ok(error instanceof run.FalLostContactError, "final: never resubmitted, never sent to another model");
    return true;
  });
  assert.equal(calls.submit, 1, "one paid request");
  assert.equal(calls.cancel, 1);
  assert.deepEqual(calls.cancelled, ["req-1"]);
  assert.ok(calls.status <= 32, "stopped polling at about 30 minutes, not 60");
});

test("one that finishes before the limit is kept as usual", async () => {
  const { runner, calls } = fakeFal(14);
  const data = await runner("fal-ai/wan/v2.7/reference-to-video", {}, "0:clip", { deadline: 30 * 60_000 });
  assert.deepEqual(data, { video: { url: "https://v" } });
  assert.equal(calls.cancel, 0);
});

test("nothing new is paid for once the time is up", async () => {
  const { runner, calls, setClock } = fakeFal(1);
  setClock(31 * 60_000);
  await assert.rejects(runner("fal-ai/kling/x", {}, "1:shot", { deadline: 30 * 60_000 }), run.FalTimeCapError);
  assert.equal(calls.submit, 0);
});

test("a re-run that picks up its earlier request still stops at the limit", async () => {
  const { runner, calls } = fakeFal();
  await assert.rejects(runner("fal-ai/x", {}, "0:clip", { deadline: 10 * 60_000, resume: () => "req-earlier" }), run.FalTimeCapError);
  assert.equal(calls.submit, 0, "no second request");
  assert.deepEqual(calls.cancelled, ["req-earlier"]);
});

test("what the creator is told", () => {
  assert.match(cap.timeCapMessage("budget"), /more than 30 minutes, so it was stopped and your credits were refunded\. Try again, or choose Standard/);
  assert.match(cap.timeCapMessage("standard"), /refunded\. Please try again\.$/);
  assert.equal(cap.TIME_CAP_NOTE, "If it isn't ready within 30 minutes, it stops and your credits are refunded.");
  assert.doesNotMatch(cap.timeCapMessage("budget") + cap.TIME_CAP_NOTE, /wan|kling|seedance|fal/i);
});

test("the worker gives every request the job's deadline and never re-runs a job past it", () => {
  const worker = read("lib/remix/worker.ts");
  assert.match(worker, /const deadline = jobDeadline\(await firstStartedAt\(job\.id\)\.catch\(\(\) => null\), Date\.now\(\)\);/);
  assert.match(worker, /\.from\("remix_job_steps"\)\s+\.select\("started_at"\)\s+\.eq\("job_id", jobId\)\s+\.order\("started_at", \{ ascending: true \}\)/);
  assert.match(worker, /stopped,\s+deadline,\s+\};/, "on every fal request");
  assert.match(worker, /if \(Date\.now\(\) > deadline\) throw new FalTimeCapError\(null\);/, "a late re-run sends nothing");
  const timeUp = worker.indexOf("if (error instanceof FalTimeCapError || Date.now() > deadline)");
  const requeue = worker.indexOf("if (!permanent && job.attempts < job.max_attempts)");
  assert.ok(timeUp > 0 && timeUp < requeue, "checked before the job would be queued again");
  const branch = worker.slice(timeUp, requeue);
  assert.match(branch, /refundCreditReservation\(job\.credit_reservation_id/);
  assert.match(branch, /status_detail: timeCapMessage\(quality\)/);
  assert.match(branch, /charged_credits: 0/);
});

// 2026-11-21: staging's Stop is gone too (Davis: "remember to remove the stop button in the remix studio").
test("no Stop anywhere, on screen or through the API", () => {
  assert.equal(cap.stopAllowed("production"), false);
  assert.equal(cap.stopAllowed("staging"), false);
  const card = read("app/remix/studio/[projectId]/GeneratingCard.tsx");
  assert.doesNotMatch(card, /CAN_STOP|Square|method: "DELETE"|>Stop</, "no button, no call");
  assert.match(card, /\{TIME_CAP_NOTE\}/, "the creator knows how long it may take");
  const route = read("app/api/remix/jobs/[jobId]/route.ts");
  const del = route.slice(route.indexOf("export async function DELETE"));
  assert.match(del, /if \(!stopAllowed\(appEnv\)\) \{\s+return NextResponse\.json\(\{ success: false, error: "A generation can't be stopped\./);
  assert.ok(del.indexOf("stopAllowed(appEnv)") < del.indexOf("stopJob("), "refused before anything is stopped or refunded");
});
