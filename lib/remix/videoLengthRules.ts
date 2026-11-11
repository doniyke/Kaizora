// Long videos (20, 25 and 30 s, Seedance 2.5 only) are offered only once the
// superadmin has priced them in Credits & Usage. Unlike the free add-on tools,
// a price of 0 here means "not offered yet", never "free": a 30-second video
// costs the provider about $14 at 720p. Pure, so the gate is tested directly.

import { LONG_VIDEO_DURATIONS, VIDEO_DURATIONS, VIDEO_RESOLUTIONS, type Conflict } from "./blueprintRules.ts";

export const LONG_VIDEO_NOT_PRICED =
  "20–30 second videos aren't offered yet: the superadmin sets their price first (Credits & Usage). Choose 5, 10 or 15 seconds.";

const isLong = (duration: number) => (LONG_VIDEO_DURATIONS as readonly number[]).includes(duration);

/** The blocking conflict for an unpriced long video, or null. */
export function longVideoPriceProblem(output: { type: string; duration?: number }, credits: number): Conflict | null {
  if (output.type !== "video" || output.duration === undefined || !isLong(output.duration)) return null;
  return credits > 0 ? null : { code: "long_video_not_priced", severity: "blocking", message: LONG_VIDEO_NOT_PRICED };
}

/** Which lengths each resolution offers now, from the price of each tier. */
export function offeredVideoLengths(priceOf: (resolution: string, duration: number) => number): Record<string, number[]> {
  return Object.fromEntries(
    VIDEO_RESOLUTIONS.map((res) => [res, VIDEO_DURATIONS.filter((d) => !isLong(d) || priceOf(res, d) > 0)]),
  );
}
