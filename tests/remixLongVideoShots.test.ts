// Long videos are made as anchored shots (≤10 s each), each continuing from the
// last frame of the one before, then joined — so nothing drifts after 10–12 s.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const r = await import(new URL("../lib/remix/longVideoRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("shots: as few as possible, at most 10 s, near-equal, covering the whole length", () => {
  const lens = (d: number) => r.planShots(d).map((s: { seconds: number }) => s.seconds);
  assert.deepEqual(lens(10), [10], "10 s is one shot");
  assert.deepEqual(lens(15), [8, 7]);
  assert.deepEqual(lens(20), [10, 10]);
  assert.deepEqual(lens(26), [9, 9, 8], "Charles's 26 s clip: three anchored shots");
  assert.deepEqual(lens(30), [10, 10, 10]);
  for (const d of [11, 15, 20, 25, 26, 30]) {
    const shots = r.planShots(d);
    assert.equal(shots.reduce((n: number, s: { seconds: number }) => n + s.seconds, 0), d, `${d}: covers the length`);
    assert.ok(shots.every((s: { seconds: number }) => s.seconds >= r.SHOT_MIN_SECONDS && s.seconds <= r.SHOT_MAX_SECONDS));
    assert.equal(shots[1].start, shots[0].seconds, "each shot starts where the last ended");
  }
});

test("each shot gets the matching piece of a reference clip, or none once it has ended", () => {
  const shot = (index: number, start: number, seconds: number) => ({ index, start, seconds });
  assert.deepEqual(r.referenceWindow(17, shot(1, 9, 9)), { start: 9, seconds: 8 });
  assert.equal(r.referenceWindow(17, shot(2, 18, 8)), null, "the 17 s clip has ended by second 18");
  assert.equal(r.referenceWindow(10, shot(1, 9, 9)), null, "a 1 s leftover is too short to send");
  assert.equal(r.referenceWindow(null, shot(0, 0, 10)), null);
});

test("shots after the first continue from the previous last frame, same look", () => {
  const first = r.shotInstruction({ index: 0, start: 0, seconds: 9 }, 3, null);
  assert.match(first, /shot 1 of 3: seconds 0–9/);
  const next = r.shotInstruction({ index: 1, start: 9, seconds: 9 }, 3, "@Image3");
  assert.match(next, /continues directly from @Image3, the last frame of the previous clip/);
  assert.match(next, /same people, faces, outfit, products, place, light and colour grade/);
});

test("wiring: long videos go shot by shot, joined, with the music unbroken", () => {
  const g = read("../lib/remix/falVideoGenerator.ts");
  assert.match(g, /if \(output\.duration <= SHOT_MAX_SECONDS\)/, "short videos: one shot, as before");
  assert.match(g, /const long = await generateInShots\(request,/);
  assert.match(g, /lastFrameUrl = await put\(`shot-\$\{shot\.index\}-last\.png`, await lastVideoFrame\(clip\)/);
  assert.match(g, /const imageUrls = \[\.\.\.ctx\.images\.map\(\(r\) => r\.url\), \.\.\.\(lastFrameUrl \? \[lastFrameUrl\] : \[\]\)\];/);
  assert.match(g, /const joined = await joinVideos\(clips, track\);/);
  const f = read("../lib/remix/videoFrames.ts");
  assert.match(f, /export async function joinVideos\(shots: Buffer\[\], audio\?: Buffer \| null\)/);
  assert.match(f, /"-map", "1:a"/, "the reference track replaces the shots' sound");
});
