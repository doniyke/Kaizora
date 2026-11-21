// How long a generation may run (Charles 2026-11-15: "For production we will remove the stop button.
// We will also cap at 20 or 30 minutes so the user can wait on their generation"). 30, not 20: a 10 s
// Budget video took 14 minutes that day, and a 15 s one is estimated at about 21 (videoEditRules.ts).
// Before, each fal request was waited for up to 30 minutes and a job re-ran up to 3 times: about 90.
// Pure.

import type { AppEnv } from "../appEnv.ts";

export const JOB_MAX_MINUTES = 30;
export const JOB_MAX_MS = JOB_MAX_MINUTES * 60_000;

/** When the job's time is up: 30 minutes after it first started (time waiting in the queue doesn't count). */
export function jobDeadline(firstStartedAt: number | null, now: number): number {
  return (firstStartedAt ?? now) + JOB_MAX_MS;
}

/** What the creator is told when the time is up. */
export function timeCapMessage(quality?: string | null): string {
  const next = quality === "budget" ? "Try again, or choose Standard for a faster result." : "Please try again.";
  return `This took more than ${JOB_MAX_MINUTES} minutes, so it was stopped and your credits were refunded. ${next}`;
}

/** What the progress card says while a generation runs. */
export const TIME_CAP_NOTE = `If it isn't ready within ${JOB_MAX_MINUTES} minutes, it stops and your credits are refunded.`;

/**
 * No Stop anywhere now: production never had it (Charles 2026-11-15) and staging's testing button is gone
 * too (Davis 2026-11-21: "remember to remove the stop button in the remix studio"). The API refuses it.
 */
export function stopAllowed(env: AppEnv): boolean {
  void env;
  return false;
}
