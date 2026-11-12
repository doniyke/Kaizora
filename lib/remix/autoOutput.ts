// The output's shape and length follow the references until the creator picks
// them: the aspect ratio of the main reference, and a video length close to the
// reference video's. Pure.

/** The allowed ratio closest to width:height (compared on a log scale, so 2:1 and 1:2 are equally far from 1:1). */
export function nearestAspect<T extends string>(width: number, height: number, allowed: readonly T[]): T | null {
  if (!(width > 0 && height > 0) || allowed.length === 0) return null;
  const target = Math.log(width / height);
  let best: T | null = null;
  let bestGap = Infinity;
  for (const ratio of allowed) {
    const [w, h] = ratio.split(":").map(Number);
    const gap = Math.abs(Math.log(w / h) - target);
    if (gap < bestGap) {
      best = ratio;
      bestGap = gap;
    }
  }
  return best;
}

/**
 * The length for a remix of a reference video: the shortest offered length that
 * holds the WHOLE clip, so nothing is ever cut (a 26 s clip is made at the 30 s
 * length and price, and stays 26 s). A clip longer than every length gets the
 * longest. Null without a reference video.
 */
export const LENGTH_TOLERANCE_SECONDS = 0.5;
export function autoVideoLength(referenceSeconds: number, offered: readonly number[]): number | null {
  if (!(referenceSeconds > 0) || offered.length === 0) return null;
  const sorted = [...offered].sort((a, b) => a - b);
  return sorted.find((d) => d + LENGTH_TOLERANCE_SECONDS >= referenceSeconds) ?? sorted[sorted.length - 1];
}

/**
 * The length written in the request ("a 10-second ad", "20 seconds", "30s", "15 sec"), when it is one
 * on offer. Charles 2026-11-12: "It's still default to 5 secs" when the request itself said 10 seconds.
 */
export function lengthInText(text: string | null | undefined, offered: readonly number[]): number | null {
  const m = String(text ?? "").match(/\b(\d{1,2})\s*(?:-\s*)?(?:seconds?|secs?|s)\b/i);
  const n = m ? Number(m[1]) : NaN;
  return offered.includes(n) ? n : null;
}
