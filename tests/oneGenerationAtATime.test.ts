// Charles 2026-11-23: "we have to make sure the user can't start another generation while one is processing".
// One generation at a time in a project: the server refuses a second job, the agent plans but never starts
// one, and a price card waits.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const lock = await import(new URL("../lib/remix/jobLockRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

const NOW = Date.parse("2026-11-23T12:00:00Z");
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();

test("a job in the project still being made holds back a new one", () => {
  assert.equal(lock.mustWait([], "a".repeat(32), NOW), false);
  assert.equal(lock.mustWait([{ idempotency_key: "b".repeat(32), created_at: ago(3) }], "a".repeat(32), NOW), true);
  assert.equal(lock.mustWait([{ idempotency_key: null, created_at: ago(3) }], "a".repeat(32), NOW), true);
  // The agent's keys too.
  assert.equal(lock.mustWait([{ idempotency_key: `agent-${"c".repeat(32)}`, created_at: ago(1) }], `agent-${"d".repeat(32)}`, NOW), true);
});

test("one campaign set is one generation: its variants start together", () => {
  const set = "e".repeat(32);
  assert.equal(lock.jobSetKey(`${set}-2`), set);
  assert.equal(lock.mustWait([{ idempotency_key: `${set}-1`, created_at: ago(0) }], `${set}-2`, NOW), false);
  assert.equal(lock.mustWait([{ idempotency_key: `${set}-1`, created_at: ago(0) }], `${"f".repeat(32)}-1`, NOW), true);
});

test("a job stuck for over an hour doesn't keep the creator from making anything", () => {
  assert.equal(lock.JOB_LOCK_WINDOW_MS, 60 * 60_000);
  assert.equal(lock.mustWait([{ idempotency_key: "b".repeat(32), created_at: ago(61) }], "a".repeat(32), NOW), false);
  assert.equal(lock.mustWait([{ idempotency_key: "b".repeat(32), created_at: ago(59) }], "a".repeat(32), NOW), true);
});

test("the server checks before any credits are held, on every path that starts a job", () => {
  const jobs = read("../lib/remix/jobs.ts");
  const create = jobs.slice(jobs.indexOf("export async function createJob"));
  assert.ok(create.indexOf("assertNothingRunning(pid, idempotencyKey)") > 0);
  assert.ok(create.indexOf("assertNothingRunning(pid, idempotencyKey)") < create.indexOf("reserveCredits("), "checked before credits are reserved");
  // The same key returns its job (a double click) before the check.
  assert.ok(create.indexOf("findJobByKey(userId, idempotencyKey)") < create.indexOf("assertNothingRunning("));
  assert.match(jobs, /ProjectError\(409, ONE_AT_A_TIME_MESSAGE\)/);
  // Every job starts through createJob: the studio route, the agent, the API.
  assert.match(read("../app/api/remix/projects/[id]/jobs/route.ts"), /createJob\(/);
  assert.match(read("../lib/remix/agentActions.ts"), /createJob\(/);
  assert.match(read("../lib/remix/agentApi.ts"), /createJob\(/);
});

test("the agent knows one is being made: it plans, it doesn't start", () => {
  const chat = read("../lib/remix/agentChat.ts");
  assert.match(chat, /if \(running\) parts\.push\(\{ text: runningJobNote\(/);
  const note = lock.runningJobNote("Making the video");
  assert.match(note, /Making the video/);
  assert.match(note, /Don't start another/);
  assert.match(note, /plan and price it/);
});

test("in the studio a plan's card waits while one is being made", () => {
  const ui = read("../app/remix/studio/[projectId]/AgentChat.tsx");
  assert.match(ui, /const generating = Boolean\(job && !TERMINAL_JOB_STATUSES\.has\(job\.status\)\)/);
  assert.match(ui, /disabled=\{state\.busy \|\| \(card\.kind === "generate" && generating\)\}/);
  assert.match(ui, /WAITS_FOR_RUNNING/);
  // The Advanced panel was already held while a job runs.
  assert.match(read("../app/remix/studio/[projectId]/page.tsx"), /busy=\{jobRunning\}/);
});
