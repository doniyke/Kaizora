// A clip looped so it always plays forward (Charles 2026-11-23: "The current phoenix doesn't move naturally":
// it was played forward then backward, so the wings and embers reversed half way). The loop is cut between
// two moments that look alike, one wing beat apart, and the seam is a short cross-fade. Pure (no server or
// file imports): scripts/generate-phoenix.mts feeds it small grey frames and runs the filter it returns.

/** The size the frames are compared at (each frame w × h grey bytes). */
export const LOOP_FRAME_SIZE = 48;
/** The seam's cross-fade, in seconds. */
export const LOOP_FADE_SECONDS = 0.25;
/** Above this average difference (0–255 per pixel) no two moments match well enough: play it forward then back instead. */
export const LOOP_MAX_DIFFERENCE = 12;

/** Average difference of two grey frames, 0–255. */
export function frameDifference(a: Uint8Array, b: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

/**
 * The best loop: two frames `start` < `end`, at least `minSeconds` apart (one full movement, not a twitch),
 * that look most alike. A longer loop wins a near tie (it repeats less often).
 */
export function bestLoop(frames: readonly Uint8Array[], fps: number, minSeconds = 3): { start: number; end: number; difference: number } | null {
  const gap = Math.round(minSeconds * fps);
  let best: { start: number; end: number; difference: number } | null = null;
  for (let i = 0; i < frames.length; i++) {
    for (let j = i + gap; j < frames.length; j++) {
      const d = frameDifference(frames[i], frames[j]);
      const better = !best || d < best.difference - 0.25 || (Math.abs(d - best.difference) <= 0.25 && j - i > best.end - best.start);
      if (better) best = { start: i, end: j, difference: d };
    }
  }
  return best;
}

/**
 * The ffmpeg filter for a forward loop from `start` to `end` seconds of `[0:v]` (after `prep`, e.g. the crop):
 * the part after the fade, then its last `fade` seconds blended into the start, so the last frame leads
 * straight into the first. The result is `end - start - fade` seconds long.
 */
export function forwardLoopFilter(prep: string, start: number, end: number, fade = LOOP_FADE_SECONDS): string {
  const s = (n: number) => n.toFixed(3);
  const bodyStart = start + fade;
  const offset = end - bodyStart - fade;
  return [
    `[0:v]${prep}split[a][b]`,
    `[a]trim=start=${s(bodyStart)}:end=${s(end)},setpts=PTS-STARTPTS,fps=30[body]`,
    `[b]trim=start=${s(start)}:end=${s(bodyStart)},setpts=PTS-STARTPTS,fps=30[head]`,
    `[body][head]xfade=transition=fade:duration=${s(fade)}:offset=${s(offset)}[v]`,
  ].join(";");
}
