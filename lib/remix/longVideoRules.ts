// Long videos are made as a series of shots, each anchored on the same
// references AND on the last frame of the shot before, then joined. One long
// generation drifts after ~10–12 s (faces, products and light wander); short
// anchored shots keep them locked for the whole length. Pure.

/** Longest single shot; longer videos are split into shots of at most this. */
export const SHOT_MAX_SECONDS = 10;
/** Shortest shot the video models accept. */
export const SHOT_MIN_SECONDS = 4;
/** Shortest piece of a reference clip worth sending with a shot (Seedance accepts ≥ 1.8 s). */
export const REF_WINDOW_MIN_SECONDS = 2;

export type Shot = { index: number; start: number; seconds: number };

/** The shots for a video of this length: as few as possible, near-equal lengths. One shot when it fits. */
export function planShots(duration: number): Shot[] {
  const total = Math.max(SHOT_MIN_SECONDS, Math.round(duration));
  const count = Math.ceil(total / SHOT_MAX_SECONDS);
  const base = Math.floor(total / count);
  const extra = total - base * count;
  const shots: Shot[] = [];
  let start = 0;
  for (let i = 0; i < count; i++) {
    const seconds = base + (i < extra ? 1 : 0);
    shots.push({ index: i, start, seconds });
    start += seconds;
  }
  return shots;
}

/** The part of a reference clip that belongs to a shot, or null when the clip has ended by then. */
export function referenceWindow(refSeconds: number | null | undefined, shot: Shot): { start: number; seconds: number } | null {
  if (!refSeconds || refSeconds <= 0) return null;
  if (shot.start >= refSeconds) return null;
  const seconds = Math.min(shot.seconds, refSeconds - shot.start);
  return seconds >= REF_WINDOW_MIN_SECONDS ? { start: shot.start, seconds } : null;
}

/**
 * What each shot is told on top of the full brief: which part of the piece it
 * is, and (after the first) to continue from the previous shot's last frame.
 */
export function shotInstruction(shot: Shot, count: number, lastFrameLabel: string | null): string {
  const window = `This clip is shot ${shot.index + 1} of ${count}: seconds ${shot.start}–${shot.start + shot.seconds} of the piece described above. Show only that part of the action.`;
  if (!lastFrameLabel) return `${window} Establish the people, products, outfit, place and light exactly as in the references.`;
  return `${window} It continues directly from ${lastFrameLabel}, the last frame of the previous clip: start from exactly that moment and keep the same people, faces, outfit, products, place, light and colour grade, with no cut or change of look.`;
}
