// Charles 2026-11-30: "Not sure if joining clips works. There's no indication that work is happening
// other than the message."
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const j = await import(new URL("../lib/enterprise/joinProgress.ts", import.meta.url).href);
const q = await import(new URL("../lib/enterprise/sequenceRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("the bar only moves forward and never says 100 before the video exists", () => {
  const steps = [
    { stage: "opening", done: 0, total: 3 },
    { stage: "opening", done: 2, total: 3 },
    { stage: "joining", done: 0, total: 30 },
    { stage: "joining", done: 15, total: 30 },
    { stage: "joining", done: 31, total: 30 },
    { stage: "saving", done: 0, total: 1 },
  ];
  const percents: number[] = steps.map((step) => j.joinPercent(step));
  assert.deepEqual([...percents].sort((a, b) => a - b), percents);
  assert.equal(percents[0], 0);
  assert.ok(percents[percents.length - 1] < 100);
  assert.equal(j.joinPercent({ stage: "joining", done: 1, total: 0 }), 20);
});

test("it says what it is doing", () => {
  assert.equal(j.joinLabel({ stage: "opening", done: 1, total: 3 }), "Opening clip 2 of 3");
  assert.equal(j.joinLabel({ stage: "joining", done: 1, total: 3 }), "Joining them into one video");
  assert.equal(j.joinLabel(null), "Joining your clips");
});

test("how much is written is read from ffmpeg, the newest line", () => {
  assert.equal(j.secondsWritten("frame=10\nout_time_us=1500000\nprogress=continue\nframe=20\nout_time_us=4000000\nprogress=continue\n"), 4);
  assert.equal(j.secondsWritten("out_time_us=N/A\nprogress=continue\n"), null);
});

test("the joined video keeps the clips' own frames a second", () => {
  assert.equal(q.parseFps("30000/1001"), 29.97);
  assert.equal(q.parseFps("24/1"), 24);
  assert.equal(q.parseFps("0/0"), null);
  const clip = (fps: number | null) => ({ width: 720, height: 1280, duration: 5, hasAudio: true, fps });
  assert.equal(q.joinFps([clip(24), clip(24)]), 24);
  assert.equal(q.joinFps([clip(24), clip(30)]), 30);
  assert.equal(q.joinFps([clip(null), clip(null)]), 30);
  const args: string[] = q.sequenceArgs(["a", "b"], [clip(24), clip(24)], "cut", "o");
  assert.equal(args[args.indexOf("-r") + 1], "24", "said for the output: ffmpeg made 25 of it otherwise");
});

test("the page, the Studio strip and the notification all follow the same join", () => {
  const route = read("../app/api/remix/projects/[id]/sequence/route.ts");
  assert.match(route, /join_id: joinId \}, \{ status: 202 \}/);
  assert.match(route, /metadata: \{ join_id: joinId \}/, "a failure can be told to the page");
  assert.match(read("../lib/enterprise/sequence.ts"), /id: joinId,/, "the finished video has the id the page waits for");
  assert.match(read("../app/remix/sequence/page.tsx"), /useJoinClips\(projectId/);
  assert.match(read("../app/remix/studio/[projectId]/VersionList.tsx"), /useJoinClips\(projectId/);
  assert.match(read("../app/remix/studio/[projectId]/page.tsx"), /\.get\("version"\)/, "the notification's link opens that version");
});
