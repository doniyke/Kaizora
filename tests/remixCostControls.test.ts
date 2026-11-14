// Remix cost controls (Charles 2026-11-13: "we're getting charged multiple times for one
// generation… one generation went 20 mins and cost roughly $15"; "Budget - WAN, Standard -
// Kling, Premium - Seedance 2.5"; "it should only allow you to add up to the max").
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const run = await import(new URL("../lib/remix/falRun.ts", import.meta.url).href);
const edit = await import(new URL("../lib/remix/videoEditRules.ts", import.meta.url).href);
const limits = await import(new URL("../lib/remix/elementLimitRules.ts", import.meta.url).href);
const orch = await import(new URL("../lib/remix/orchestrationRules.ts", import.meta.url).href);
const quality = await import(new URL("../lib/remix/qualityRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

// ── One paid request, never two ─────────────────────────────────────────────

type Step = { status?: string; throws?: unknown };
function fakeFal(statuses: Step[], result: { data?: unknown; throws?: unknown } = { data: { video: { url: "https://v" } } }) {
  const calls = { submit: 0, status: 0, result: 0, cancel: 0, submittedIds: [] as string[] };
  let clock = 0;
  const queue = {
    async submit() {
      calls.submit += 1;
      const id = `req-${calls.submit}`;
      calls.submittedIds.push(id);
      return { request_id: id };
    },
    async status() {
      const step = statuses[Math.min(calls.status, statuses.length - 1)];
      calls.status += 1;
      if (step.throws) throw step.throws;
      return { status: step.status! };
    },
    async result() {
      calls.result += 1;
      if (result.throws) throw result.throws;
      return { data: result.data };
    },
    async cancel() {
      calls.cancel += 1;
      return {};
    },
  };
  const runner = run.createFalRunner(queue, {
    pollMs: 1000,
    lostContactMs: 5000,
    maxWaitMs: 60_000,
    stopCheckMs: 0,
    sleep: async (ms: number) => {
      clock += ms;
    },
    now: () => clock,
  });
  return { runner, calls };
}
const network = Object.assign(new Error("fetch failed"), {});

test("a dropped connection while fal works keeps following the same request: one submit, one bill", async () => {
  const { runner, calls } = fakeFal([{ throws: network }, { throws: network }, { status: "IN_PROGRESS" }, { status: "COMPLETED" }]);
  const saved: string[] = [];
  const data = await runner("kling/v4/video-to-video/edit", { prompt: "p" }, "0:edit/clip", { submitted: (_k: string, _e: string, id: string) => void saved.push(id) });
  assert.deepEqual(data, { video: { url: "https://v" } });
  assert.equal(calls.submit, 1, "never submitted again");
  assert.deepEqual(saved, ["req-1"], "the request id is saved the moment it is submitted");
});

test("a re-run after a restart picks up the saved request instead of paying again", async () => {
  const { runner, calls } = fakeFal([{ status: "COMPLETED" }]);
  const data = await runner("kling/v4/video-to-video/edit", {}, "0:edit/clip", { resume: (key: string) => (key === "0:edit/clip" ? "req-old" : null) });
  assert.deepEqual(data, { video: { url: "https://v" } });
  assert.equal(calls.submit, 0);
});

test("a saved request that fal says failed (nothing made, nothing billed) is submitted again", async () => {
  let submits = 0;
  const runner = run.createFalRunner(
    {
      submit: async () => ({ request_id: `req-new-${++submits}` }),
      status: async () => ({ status: "COMPLETED" }),
      result: async (_e: string, o: { requestId: string }) => {
        if (o.requestId === "req-old") throw Object.assign(new Error("model failed"), { status: 422 });
        return { data: { ok: o.requestId } };
      },
      cancel: async () => ({}),
    },
    { sleep: async () => undefined, pollMs: 0 },
  );
  assert.deepEqual(await runner("x", {}, "k", { resume: () => "req-old" }), { ok: "req-new-1" });
  assert.equal(submits, 1);
});

test("losing contact for good fails without resubmitting, and no other model is tried", async () => {
  const { runner, calls } = fakeFal([{ throws: network }]);
  await assert.rejects(runner("bytedance/seedance-2.5/reference-to-video", {}, "0:call-0"), (e: Error) => e.name === "FalLostContactError");
  assert.equal(calls.submit, 1);
  assert.equal(orch.fallbackDecision(new run.FalLostContactError("lost", "req-1")), "stop", "the backup model would be paid for the same work");
  assert.equal(orch.fallbackDecision(network), "try_next", "a failure before anything was submitted may still move on");
});

test("Stop while the request still waits in fal's queue cancels it (fal doesn't bill it)", async () => {
  const { runner, calls } = fakeFal([{ status: "IN_QUEUE" }]);
  await assert.rejects(runner("kling/v4/video-to-video/edit", {}, "0:edit/clip", { stopped: async () => true }), (e: Error) => e.name === "FalCancelledError");
  assert.equal(calls.cancel, 1);
  assert.equal(orch.fallbackDecision(new run.FalCancelledError("req-1")), "stop");
});

test("Stop once fal has started: the paid render is waited for and kept, not thrown away", async () => {
  const { runner, calls } = fakeFal([{ status: "IN_PROGRESS" }, { status: "COMPLETED" }]);
  assert.deepEqual(await runner("kling/v4/video-to-video/edit", {}, "k", { stopped: async () => true }), { video: { url: "https://v" } });
  assert.equal(calls.cancel, 0);
});

test("fal's own failure is passed on as it is (a failed request isn't billed, so a backup may run)", async () => {
  const { runner } = fakeFal([{ status: "COMPLETED" }], { throws: Object.assign(new Error("downstream service error"), { status: 500 }) });
  await assert.rejects(runner("x", {}, "k"), (e: Error & { status?: number }) => e.status === 500 && e.name !== "FalLostContactError");
  assert.equal(run.isFalAnswer({ status: 422 }), true);
  assert.equal(run.isFalAnswer({ status: 503 }), false, "a gateway hiccup is not fal's answer about the request");
  assert.equal(run.isFalAnswer(network), false);
});

test("every paid fal call in the video and image generators goes through falRun", () => {
  for (const file of ["../lib/remix/falVideoGenerator.ts", "../lib/remix/falImageGenerator.ts"]) {
    assert.doesNotMatch(read(file), /fal\.subscribe\(/, file);
  }
  const worker = read("../lib/remix/worker.ts");
  assert.match(worker, /resume: \(key\) => earlier\.get\(key\) \?\? null,/);
  assert.match(worker, /update\(\{ output: \{ fal_requests: falRequests \} \}\)/, "saved as soon as it is submitted");
  assert.match(worker, /const earlier = job\.attempts > 1 \? await submittedRequests\(job\.id\) : new Map/);
});

// ── One generation per request ───────────────────────────────────────────────

test("no automatic retries: one paid generation per request; the creator chooses to pay for another", () => {
  assert.match(read("../lib/remix/blueprints.ts"), /const settings = \{ \.\.\.\(await loadRetryBilling\(\)\), maxRetries: 0 \};/);
  assert.match(read("../app/remix/studio/[projectId]/CanvasView.tsx"), /"Fix the weakest part"/, "the paid next try is the creator's click");
});

test("new creators start on Budget", () => {
  assert.equal(quality.DEFAULT_QUALITY, "budget");
});

// ── Clip edits by tier ───────────────────────────────────────────────────────

test("edits: Budget on Wan 2.7 (clips up to 10 s, one picture), Standard on Kling 720p, Premium on Kling 1080p", () => {
  const plan = (seconds: number, elements = 1, imageUrls = 0) => ({ seconds, elements: Array(elements).fill("e"), imageUrls: Array(imageUrls).fill("i") });
  assert.deepEqual(edit.editModelsFor("budget", plan(8)), ["wan", "kling"], "Kling only if Wan fails");
  assert.deepEqual(edit.editModelsFor("budget", plan(10)), ["wan", "kling"]);
  // 2026-11-14: a longer clip is edited on Wan in parts, and a place photo beside the person is left out (said so).
  assert.deepEqual(edit.editModelsFor("budget", plan(12)), ["wan", "kling"], "edited in parts of up to 10 s");
  assert.deepEqual(edit.editModelsFor("budget", plan(31)), ["kling"], "past the 30 s an edit can be");
  assert.deepEqual(edit.editModelsFor("budget", plan(8, 2)), ["kling"], "Wan takes one picture: two subjects stay on Kling");
  assert.deepEqual(edit.editModelsFor("budget", plan(8, 1, 1)), ["wan", "kling"]);
  assert.deepEqual(edit.editModelsFor("standard", plan(8)), ["kling"]);
  assert.deepEqual(edit.editModelsFor(undefined, plan(8)), ["kling"]);
  assert.equal(edit.editResolutionFor("budget"), "720p");
  assert.equal(edit.editResolutionFor("standard"), "720p");
  assert.equal(edit.editResolutionFor(undefined), "1080p", "Premium keeps the sharper faces");

  const refs = [
    { role: "character", media: "image", position: 0, url: "https://c" },
    { role: "motion", media: "video", position: 1, url: "https://v", durationSeconds: 11 },
  ];
  const at = (q?: string) => edit.buildEditPlan({ instruction: "Swap the person", change: {}, keep: [], output: { duration: 15, resolution: "480p", ...(q ? { quality: q } : {}) } }, refs, refs[1]).resolution;
  assert.equal(at("budget"), "720p");
  assert.equal(at("standard"), "720p");
  assert.equal(at(), "1080p");
});

test("Wan gets the same instruction in its own words", () => {
  const p = edit.wanEditPrompt({ prompt: "Edit @Video1. @Element1 is the new person: replace only the face of the main person in @Video1 with @Element1.", people: ["https://c"] });
  assert.equal(p, "Edit the video. the person in the reference image is the new person: replace only the face of the main person in the video with the person in the reference image.");
  assert.doesNotMatch(edit.wanEditPrompt({ prompt: "Use @Element1 and @Image2", people: [] }), /@/);
});

test("what an edit costs: Wan bills what comes out, Kling bills the clip in and out", () => {
  // The invoice in Charles's recording: a 10.775 s clip at 1080p, 21.55 billed seconds at $0.157 = $3.38.
  assert.equal(edit.editCostUsd(10.775, "1080p"), 3.3834);
  assert.equal(edit.editCostUsd(10.775, "720p"), 2.0257);
  assert.equal(edit.wanEditCostUsd(10), 1);
});

// ── Elements: no more than a video can use ───────────────────────────────────

test("a project holds no more pictures than a video can use; a sheet counts as its sheet and one photo", () => {
  const pic = (i: number, extra: Record<string, unknown> = {}) => ({ id: `p${i}`, role: "other", position: i, media_type: "image", dna: null, ...extra });
  const nine = Array.from({ length: 9 }, (_, i) => pic(i));
  assert.equal(limits.MAX_PROJECT_PICTURES, 9);
  assert.equal(limits.pictureLimitProblem(nine.slice(0, 8), [pic(99)]), null, "the 9th fits");
  assert.match(limits.pictureLimitProblem(nine, [pic(99)])!, /^This project already has 9 pictures, the most a video can use\. Remove one with the bin/);
  assert.match(limits.pictureLimitProblem(nine.slice(0, 7), [pic(97), pic(98), pic(99)])!, /room for 2 more \(this adds 3\)/);
  const clip = { id: "v", role: "motion", position: 20, media_type: "video", dna: null };
  assert.equal(limits.pictureLimitProblem(nine, [clip]), null, "clips and sounds aren't pictures");

  // Four angles of one character plus their sheet: the model gets the sheet and one angle (2 pictures).
  const angles = Array.from({ length: 4 }, (_, i) => ({ id: `a${i}`, role: "character", position: i, media_type: "image", dna: { name: "Mia" } }));
  const sheet = { id: "s", role: "character", position: 9, media_type: "image", dna: { name: "Mia", sheet: true } };
  const others = Array.from({ length: 6 }, (_, i) => pic(10 + i));
  assert.equal(limits.pictureLimitProblem([...angles, ...others], [sheet]), null, "a sheet replaces its angles, so it never pushes past the limit");
});

test("the same file can't be added twice", () => {
  const existing = [{ source_asset_id: "a1", storage_bucket: "assets", storage_path: "x/1.png" }];
  assert.equal(limits.isDuplicateReference(existing, { source_asset_id: "a1", storage_bucket: "assets", storage_path: "x/1.png" }), true);
  assert.equal(limits.isDuplicateReference(existing, { source_asset_id: null, storage_bucket: "assets", storage_path: "x/1.png" }), true);
  assert.equal(limits.isDuplicateReference(existing, { source_asset_id: "a2", storage_bucket: "assets", storage_path: "x/2.png" }), false);
  const projects = read("../lib/remix/projects.ts");
  assert.match(projects, /if \(isDuplicateReference\(existing \?\? \[\], ref\)\) throw new ProjectError\(409, "This file is already in the project\."\);/);
  assert.match(read("../lib/remix/sheetGen.ts"), /\{ sheet: true \}\);/);
  assert.match(read("../lib/remix/savedSubjects.ts"), /const problem = pictureLimitProblem\(/);
  assert.match(read("../app/remix/studio/[projectId]/VaultPicker.tsx"), /const noRoom = full \|\| \(a\.content_type === "image" && picturesFull\);/);
});
