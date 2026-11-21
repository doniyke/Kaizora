// Time limits for a Decision Layer video analysis (Charles 2026-11-19: "my analysis took 12 minutes. It
// should only take 1-4 minutes" … "I thought the decision layer had a time limit"). The analysis ran
// seven model calls one after another, plus two Replicate music models that can take minutes to wake.
// Now the reading, the listening, the music check and the lip sync run together, then the scoring,
// then the fix plan and the pricing together, each with a limit. A step the decision can do without
// (the sound, the music, the lip sync, the coaching, the edits) is left out when it runs over; one it
// can't (the frames, the scores) stops the run and nothing is charged. Pure, so it is tested directly.

// Charles 2026-11-21: "Bump the decision layer analysis time up to 8 minutes … The current time limit is
// not near enough time": steps were being cut (the listening now runs on Pro, the lip sync adds its timing
// probe). Each limit is about doubled, so a whole video analysis can take up to 8 minutes; the answer keeps
// the connection alive meanwhile (lib/heartbeatResponse.ts), as Railway closes a silent request at 5.

/** The whole analysis, at most (the page waits a little longer than this). */
export const VIDEO_ANALYSIS_LIMIT_MS = 8 * 60_000;

/** Each step's limit. Worst case: 180 + 150 + 120 s of model time, about 8 minutes with the upload. */
export const VIDEO_STAGE_LIMITS_MS = {
  /** Reading the frames (needed). */
  describe: 180_000,
  /** Transcript and sound quality (left out past this). */
  audio: 150_000,
  /** The Replicate music classifiers (left out past this; a cold start takes minutes). */
  music: 90_000,
  /** Lips against the sound, from the start of the run (left out past this). */
  lipSync: 300_000,
  /** The six-axis scores (needed). */
  score: 150_000,
  /** The roadmap and pricing; the edits and alignment (each left out past this). */
  coaching: 120_000,
  alignment: 120_000,
} as const;

export type VideoStage = keyof typeof VIDEO_STAGE_LIMITS_MS;

/** Frames read from a video: fewer on Fast (the default), all forty on Full depth. */
export function framesFor(analysisMode: unknown): number {
  return analysisMode === "full" ? 40 : 24;
}

/** A step that ran past its limit. */
export class StageTimeout extends Error {
  readonly code = "DECISION_LAYER_STAGE_TIMEOUT";
  readonly stage: string;
  readonly ms: number;
  constructor(stage: string, ms: number) {
    super(`The ${stage} step took longer than ${Math.round(ms / 1000)} s.`);
    this.stage = stage;
    this.ms = ms;
  }
}

export function isStageTimeout(error: unknown): error is StageTimeout {
  return (error as { code?: unknown } | null)?.code === "DECISION_LAYER_STAGE_TIMEOUT";
}

/** The work's result, or a StageTimeout once `ms` pass. The work itself is left to finish unheard. */
export function withTimeLimit<T>(work: Promise<T>, ms: number, stage: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new StageTimeout(stage, ms)), Math.max(0, ms));
  });
  // A late failure of work no one waits for any more is not an unhandled rejection.
  work.catch(() => undefined);
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

/** The work's result, or `fallback` when it runs past `ms` or fails: for steps the decision can do without. */
export async function orFallback<T>(work: Promise<T>, ms: number, stage: string, fallback: T, log: (message: string) => void = console.warn): Promise<T> {
  try {
    return await withTimeLimit(work, ms, stage);
  } catch (error) {
    log(`[decision-layer/video] ${stage} left out: ${error instanceof Error ? error.message : String(error)}`);
    return fallback;
  }
}

/** The time left of a limit that started at `startedAt` (never below `floor`). */
export function remainingMs(limitMs: number, startedAt: number, now = Date.now(), floor = 2_000): number {
  return Math.max(floor, limitMs - (now - startedAt));
}
