// Charles 2026-11-23: "The current phoenix doesn't move naturally" (it played forward then backward) and
// "Let's replace the phoenix". The new clip loops always forward, cut between two moments a wing beat apart.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const loop = await import(new URL("../lib/brandLoopRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

/** A fake beat: a bright bar moving across a 48×48 frame, one sweep every `period` frames. */
function beat(frames: number, period: number): Uint8Array[] {
  const size = loop.LOOP_FRAME_SIZE;
  return Array.from({ length: frames }, (_, f) => {
    const px = new Uint8Array(size * size);
    const x = Math.round(((f % period) / period) * (size - 1));
    for (let y = 0; y < size; y++) px[y * size + x] = 255;
    return px;
  });
}

test("the loop is cut between two moments that look alike, a whole movement apart", () => {
  const frames = beat(300, 120); // 10 s at 30 fps, a 4 s beat
  const best = loop.bestLoop(frames, 30, 3);
  assert.ok(best);
  assert.equal(best.difference, 0);
  const off = (best.end - best.start) % 120;
  assert.ok(Math.min(off, 120 - off) <= 3, "a whole number of beats (the bar holds each place ~2.5 frames)");
  assert.ok(best.end - best.start >= 90, "at least the minimum length");
});

test("nothing alike: the difference says so (the script then plays it forward and back)", () => {
  const size = loop.LOOP_FRAME_SIZE;
  const frames = Array.from({ length: 150 }, (_, f) => new Uint8Array(size * size).fill(f));
  const best = loop.bestLoop(frames, 30, 3);
  assert.ok(best && best.difference > loop.LOOP_MAX_DIFFERENCE);
});

test("the filter plays the body, then fades its end into the start: it never runs backward", () => {
  const f = loop.forwardLoopFilter("fps=30,", 5.333, 9.567);
  assert.match(f, /\[a\]trim=start=5\.583:end=9\.567,setpts=PTS-STARTPTS,fps=30\[body\]/);
  assert.match(f, /\[b\]trim=start=5\.333:end=5\.583,setpts=PTS-STARTPTS,fps=30\[head\]/);
  assert.match(f, /xfade=transition=fade:duration=0\.250:offset=3\.734\[v\]/);
  assert.doesNotMatch(f, /reverse/);
});

test("the phoenix script loops forward by default; the landing page fades its edges and shows it larger", () => {
  const script = read("../scripts/generate-phoenix.mts");
  assert.match(script, /const loop = args\.includes\("--boomerang"\) \? null : bestLoop\(frames, FPS\);/);
  assert.match(script, /const forward = loop && loop\.difference <= LOOP_MAX_DIFFERENCE;/);
  assert.match(script, /--pad/);
  assert.match(read("../app/components/kaizora/PhoenixFire.tsx"), /radial-gradient\(closest-side, #000 74%, transparent 100%\)/);
  assert.match(read("../app/page.tsx"), /<PhoenixFire size=\{260\}/);
  assert.match(read("../lib/brandAssets.ts"), /ready: true,/);
});
