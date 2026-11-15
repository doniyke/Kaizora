// One paid fal request, run so it is never paid for twice.
//
// fal.subscribe() submits a request and polls it. When the poll fails (a
// network blip, a server restart, a deploy), the request keeps running on fal
// and is billed when it finishes, but subscribe() throws. Every retry, backup
// model or job re-run after that submitted the same work again and paid again
// (Charles 2026-11-13: "we're getting charged multiple times for one
// generation"; fal's billing showed 11+ Kling edits for a few requests).
//
// Here the request is submitted once and its id is handed to the caller, which
// saves it. A failed poll is retried on the same request; a job re-run after a
// restart passes the saved id back and picks up the same request, whatever
// state it is in. Only a failure fal itself reports (the model refused or
// errored, which fal doesn't bill) ends in an error that may move on to
// another model.

import { fal } from "@fal-ai/client";

let configured = false;
function ensureConfigured() {
  if (!configured) {
    fal.config({ credentials: process.env.FAL_AI_KEY! });
    configured = true;
  }
}

/** Lost contact with a request that may still finish and be billed: never resubmit it, never move to another model. */
export class FalLostContactError extends Error {
  readonly requestId: string;
  constructor(message: string, requestId: string) {
    super(message);
    this.name = "FalLostContactError";
    this.requestId = requestId;
  }
}

/** The creator pressed Stop while the request was still waiting in fal's queue: it was cancelled, nothing is billed. */
export class FalCancelledError extends FalLostContactError {
  constructor(requestId: string) {
    super("Stopped before the provider started.", requestId);
    this.name = "FalCancelledError";
  }
}

/**
 * The generation ran past its time limit (timeCapRules.ts): the request was cancelled (a running one
 * may still finish at fal) and the job is refunded. Final, like lost contact: never resubmitted, never
 * moved to another model.
 */
export class FalTimeCapError extends FalLostContactError {
  constructor(requestId: string | null) {
    super("The generation ran past its time limit.", requestId ?? "");
    this.name = "FalTimeCapError";
  }
}

export type FalRunHooks = {
  /** True once the creator pressed Stop: a request still waiting in fal's queue is cancelled (not billed). */
  stopped?: () => Promise<boolean>;
  /** A request submitted before (a job re-run after a restart): picked up instead of a new one. */
  resume?: (key: string) => string | null | undefined;
  /** The request was submitted: save its id so a re-run can pick it up. */
  submitted?: (key: string, endpoint: string, requestId: string) => Promise<void> | void;
  /** When the job's time is up (ms since epoch): nothing new is submitted after it, and a waiting request is cancelled. */
  deadline?: number;
};

/** The parts of fal's queue client a run uses (the real one, or a fake in tests). */
export type FalQueue = {
  submit(endpoint: string, options: { input: never }): Promise<{ request_id: string }>;
  status(endpoint: string, options: { requestId: string; logs: boolean }): Promise<{ status: string }>;
  result(endpoint: string, options: { requestId: string }): Promise<{ data: unknown }>;
  cancel(endpoint: string, options: { requestId: string }): Promise<unknown>;
};

export type FalTiming = {
  pollMs: number;
  /** How long the status may be unreachable before giving up on this run (the request is kept for a re-run). */
  lostContactMs: number;
  /** The longest any one request is waited for. */
  maxWaitMs: number;
  /** How often Stop is checked while a request waits in fal's queue. */
  stopCheckMs: number;
  sleep: (ms: number) => Promise<unknown>;
  now: () => number;
};

const DEFAULT_TIMING: FalTiming = {
  pollMs: 4_000,
  lostContactMs: 4 * 60_000,
  maxWaitMs: 30 * 60_000,
  stopCheckMs: 12_000,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
};

/** An error from fal about the request itself (it failed or was refused), not about reaching fal. */
export function isFalAnswer(error: unknown): boolean {
  const status = Number((error as { status?: number })?.status);
  return Number.isFinite(status) && status >= 400 && status < 600 && ![408, 429, 502, 503, 504].includes(status);
}

/** A falRun bound to a queue client: the real one below, or a fake in tests. */
export function createFalRunner(queue: FalQueue, timing: Partial<FalTiming> = {}) {
  const t = { ...DEFAULT_TIMING, ...timing };

  async function waitForResult<T>(endpoint: string, requestId: string, stopped?: () => Promise<boolean>, deadline?: number): Promise<T> {
    const started = t.now();
    let lastContact = t.now();
    let lastStopCheck = -Infinity;
    for (;;) {
      try {
        const status = await queue.status(endpoint, { requestId, logs: false });
        lastContact = t.now();
        if (status.status === "COMPLETED") break;
        // Still queued and the creator stopped: cancel it before fal starts (and bills) it. Once it is
        // running it is paid for, so it is waited for and kept (the worker keeps a finished render on Stop).
        if (status.status === "IN_QUEUE" && stopped && t.now() - lastStopCheck >= t.stopCheckMs) {
          lastStopCheck = t.now();
          if (await stopped().catch(() => false)) {
            const cancelled = await queue.cancel(endpoint, { requestId }).then(() => true, () => false);
            if (cancelled) throw new FalCancelledError(requestId);
          }
        }
      } catch (error) {
        if (error instanceof FalCancelledError) throw error;
        // fal answered that this request is unknown or failed: that is its answer, not a lost connection.
        if (isFalAnswer(error)) throw error;
        if (t.now() - lastContact > t.lostContactMs) {
          throw new FalLostContactError(`Lost contact with the provider while it was working (request ${requestId}).`, requestId);
        }
      }
      // The job's time is up: cancel it (a queued request is never run or billed; a running one gets
      // fal's cancel signal and may still finish) and stop waiting.
      if (deadline !== undefined && t.now() > deadline) {
        await queue.cancel(endpoint, { requestId }).catch(() => undefined);
        throw new FalTimeCapError(requestId);
      }
      if (t.now() - started > t.maxWaitMs) {
        throw new FalLostContactError(`The provider is still working after ${Math.round(t.maxWaitMs / 60_000)} minutes (request ${requestId}).`, requestId);
      }
      await t.sleep(t.pollMs);
    }
    // The result: a failed request throws fal's own error here (not billed by fal).
    let lastError: unknown = null;
    for (let tryNo = 0; tryNo < 4; tryNo += 1) {
      try {
        return (await queue.result(endpoint, { requestId })).data as T;
      } catch (error) {
        if (isFalAnswer(error)) throw error;
        lastError = error;
        await t.sleep(t.pollMs * (tryNo + 1));
      }
    }
    throw new FalLostContactError(
      `Couldn't read the finished result from the provider (request ${requestId}): ${lastError instanceof Error ? lastError.message : String(lastError)}`,
      requestId,
    );
  }

  /**
   * Runs `input` on `endpoint` once. `key` names this call within the job
   * ("0:edit/clip:<endpoint>"), so a re-run finds the request it submitted.
   */
  return async function run<T = unknown>(endpoint: string, input: Record<string, unknown>, key: string, hooks?: FalRunHooks): Promise<T> {
    const previous = hooks?.resume?.(key);
    if (previous) {
      try {
        const data = await waitForResult<T>(endpoint, previous, hooks?.stopped, hooks?.deadline);
        console.info("[remix/fal] picked up an earlier request instead of paying again", { endpoint, key });
        return data;
      } catch (error) {
        // Gone or failed at fal (nothing was made, nothing billed): a new request is fine.
        if (error instanceof FalLostContactError || !isFalAnswer(error)) throw error;
      }
    }
    // No new paid request once the job's time is up.
    if (hooks?.deadline !== undefined && t.now() > hooks.deadline) throw new FalTimeCapError(null);
    const { request_id: requestId } = await queue.submit(endpoint, { input: input as never });
    try {
      await hooks?.submitted?.(key, endpoint, requestId);
    } catch (error) {
      console.error("[remix/fal] couldn't save the request id", error instanceof Error ? error.message : error);
    }
    return waitForResult<T>(endpoint, requestId, hooks?.stopped, hooks?.deadline);
  };
}

let realRunner: ReturnType<typeof createFalRunner> | null = null;

/** One paid fal request, run so it is never paid for twice (see the top of this file). */
export function falRun<T = unknown>(endpoint: string, input: Record<string, unknown>, key: string, hooks?: FalRunHooks): Promise<T> {
  ensureConfigured();
  realRunner ??= createFalRunner(fal.queue as unknown as FalQueue);
  return realRunner<T>(endpoint, input, key, hooks);
}
