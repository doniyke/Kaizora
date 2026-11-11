import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { waveformPeaks, formatTime } = await import(new URL("../lib/remix/waveform.ts", import.meta.url).href);
const { CHECKED_FRAME_FRACTIONS } = await import(new URL("../lib/remix/checkRules.ts", import.meta.url).href);
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("waveform peaks: one per bar, normalised to the loudest", () => {
  const samples = [0, 0.1, -0.2, 0.05, 0.5, -0.4, 0, 0];
  assert.deepEqual(waveformPeaks(samples, 4), [0.2, 0.4, 1, 0]);
});

test("waveform peaks: silence stays flat and odd sizes cover every sample", () => {
  assert.deepEqual(waveformPeaks(new Float32Array(10), 3), [0, 0, 0]);
  const peaks = waveformPeaks([0, 0, 0, 0, 0, 0, 0, 0.9], 3);
  assert.equal(peaks.length, 3);
  assert.equal(peaks[2], 1, "the last sample lands in the last bar");
  assert.equal(waveformPeaks([0.3], 0).length, 1, "at least one bar");
});

test("time formatting", () => {
  assert.equal(formatTime(0), "0:00");
  assert.equal(formatTime(7.9), "0:07");
  assert.equal(formatTime(65), "1:05");
  assert.equal(formatTime(Number.NaN), "0:00");
  assert.equal(formatTime(-3), "0:00");
});

test("the timeline marks exactly the frames the check extracts", () => {
  assert.deepEqual([...CHECKED_FRAME_FRACTIONS], [0.15, 0.5, 0.85]);
  assert.match(read("../lib/remix/videoFrames.ts"), /fractions: readonly number\[\] = CHECKED_FRAME_FRACTIONS/);
  assert.match(read("../app/remix/studio/[projectId]/MediaTimeline.tsx"), /CHECKED_FRAME_FRACTIONS\.map/);
});
