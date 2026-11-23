// One generation at a time in a project (Charles 2026-11-23: "we have to make sure the user can't start
// another generation while one is processing"). While a job in a project is unfinished, no other job starts
// there: not from the agent, a price card, the Advanced panel or the API. The creator can still talk to the
// agent and have the next one planned and priced; it starts once this one is done. One campaign set (its
// variants are started together, one job each) counts as one generation. Pure (no server imports).

/** A job that is still being made. */
export const UNFINISHED_JOB_STATUSES = ["queued", "running", "checking", "correcting"] as const;

/**
 * An unfinished job older than this no longer holds the project. The worker puts a stalled job back after
 * 10 minutes and a job's own time budget is 8, so one still unfinished after an hour is stuck, and must
 * not keep the creator from making anything.
 */
export const JOB_LOCK_WINDOW_MS = 60 * 60_000;

export const ONE_AT_A_TIME_MESSAGE =
  "A generation is already being made in this project. Only one runs at a time: start the next one when it's done.";

/** The note on a card that waits for the running generation. */
export const WAITS_FOR_RUNNING = "One generation at a time: this one can start when the current one is done.";

/** The set a job's idempotency key belongs to: a campaign variant's key is its set's key plus "-<n>". */
export function jobSetKey(idempotencyKey: string): string {
  return idempotencyKey.replace(/-\d+$/, "");
}

export type RunningJob = { idempotency_key: string | null; created_at: string };

/**
 * Whether a new job with this key has to wait: some job in the project is still being made, is recent
 * enough to be real, and is not from the same campaign set.
 */
export function mustWait(running: readonly RunningJob[], idempotencyKey: string, now: number): boolean {
  const set = jobSetKey(idempotencyKey);
  return running.some((j) => {
    const at = Date.parse(j.created_at);
    if (!Number.isFinite(at) || now - at > JOB_LOCK_WINDOW_MS) return false;
    return !j.idempotency_key || jobSetKey(j.idempotency_key) !== set;
  });
}

/** What the agent is told while a generation is running in the project. */
export function runningJobNote(statusDetail: string | null): string {
  return [
    `A generation is being made in this project right now${statusDetail ? ` (${statusDetail.replace(/\s+/g, " ").trim().slice(0, 120)})` : ""}.`,
    "Only one generation runs at a time. Don't start another and don't say you started one.",
    "If the creator asks for something new, you may plan and price it: the card waits, and they press it once the current one is done. Say so in one short line.",
    "Questions and answers are fine as usual.",
  ].join(" ");
}
