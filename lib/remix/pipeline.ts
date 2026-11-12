// One remix job's steps, independent of providers and the database:
//   generate → store → validate → (bounded automatic correction) → version
// Every side effect is injected, so the orchestration is unit-tested with
// fakes and each later step (generation, checks, correction) plugs in here.
// Pure — no server imports.
import { overallFidelity } from "./checkRules.ts";

export class PermanentRemixError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentRemixError";
  }
}

export type JobStatus = "running" | "checking" | "correcting";

export type ValidationOutcome = {
  /** True when every checked element is acceptable (or nothing was checkable). */
  passed: boolean;
  /** Kept elements that came back weak. */
  weak: string[];
  /** Per element: method and result, stored on the version. */
  results: Record<string, unknown>;
};

/** How the next attempt should differ; produced by the correction planner. */
export type CorrectionStrategy = Record<string, unknown>;

export type PipelineDeps = {
  setStatus(status: JobStatus, detail: string): Promise<void>;
  generate(attempt: number, strategy: CorrectionStrategy | null): Promise<{ outputUrl: string }>;
  store(outputUrl: string, attempt: number): Promise<{ path: string }>;
  validate(path: string, attempt: number): Promise<ValidationOutcome>;
  /** Null when there is no supported way to improve the weak elements. */
  planCorrection(weak: string[], attempt: number, validation?: ValidationOutcome): CorrectionStrategy | null;
  /** Called once per attempt: the weaker ones first, the best one LAST (the newest version is the one shown). */
  createVersion(input: { path: string; validation: ValidationOutcome; attempt: number; best: boolean }): Promise<{ versionId: string }>;
};

export type PipelineResult = {
  versionId: string;
  /** Automatic retries actually used (what the creator may be charged for). */
  retriesUsed: number;
  passed: boolean;
};

/**
 * Runs one job. Returns the version to show; throws on failure.
 * A PermanentRemixError means retrying the whole job would not help.
 */
export async function runRemixPipeline(
  deps: PipelineDeps,
  options: { maxRetries: number; candidates?: number; timeBudgetMs?: number; now?: () => number },
): Promise<PipelineResult> {
  const maxRetries = Math.max(0, Math.floor(options.maxRetries));
  // A retry starts only if, at the pace of the last try, it ends within the time budget
  // (Charles 2026-11-12: "This has been building nonstop for 20 mins. This can't happen.").
  const now = options.now ?? (() => Date.now());
  const started = now();
  // Versions made side by side in each round (candidateRules.ts); each try has its own number.
  const candidates = Math.max(1, Math.floor(options.candidates ?? 1));
  let attempt = 0;
  let strategy: CorrectionStrategy | null = null;
  type Attempt = { path: string; validation: ValidationOutcome; attempt: number };
  const attempts: Attempt[] = [];
  let best: Attempt | null = null;

  while (true) {
    const focus = typeof strategy?.reason === "string" && strategy.reason ? ` ${strategy.reason}` : " the result";
    await deps.setStatus(
      attempt === 0 ? "running" : "correcting",
      attempt === 0 ? "Generating your remix" : `Improving${focus} (retry ${attempt} of ${maxRetries})`,
    );
    const tries = Array.from({ length: candidates }, (_, c) => attempt * candidates + c);
    const roundStarted = now();
    const round = await Promise.all(
      tries.map(async (tryNo) => {
        const { outputUrl } = await deps.generate(tryNo, strategy);
        const { path } = await deps.store(outputUrl, tryNo);
        if (tryNo === tries[0]) await deps.setStatus("checking", "Checking what you asked to keep");
        return { path, validation: await deps.validate(path, tryNo), attempt: tryNo };
      }),
    );

    // The best try is shown: the fewest weak elements, then the higher overall rating.
    for (const t of round) {
      attempts.push(t);
      if (!best || isBetterAttempt(t.validation, best.validation)) best = t;
    }

    if (round.some((t) => t.validation.passed)) break;

    const roundMs = now() - roundStarted;
    if (options.timeBudgetMs && now() - started + roundMs > options.timeBudgetMs) break; // no time for another try: show the best
    const next = attempt < maxRetries ? deps.planCorrection(best!.validation.weak, attempt, best!.validation) : null;
    if (!next) break; // out of retries or no supported correction: show the best
    strategy = next;
    attempt += 1;
  }

  if (!best) throw new Error("No attempt was made.");
  const shown: Attempt = best;
  // Other tries are kept only when they passed every check: a weak or broken try is never a version.
  // Weaker first, the best last: it becomes the newest version, the one on screen.
  const others = attempts
    .filter((a) => a !== shown && a.validation.passed)
    .sort((a, b) => (isBetterAttempt(a.validation, b.validation) ? 1 : -1));
  for (const other of others) await deps.createVersion({ ...other, best: false });
  const { versionId } = await deps.createVersion({ ...shown, best: true });
  return { versionId, retriesUsed: attempt, passed: shown.validation.passed };
}

/** True when `a` beats `b`: fewer weak elements, or as many and a higher overall rating. */
export function isBetterAttempt(a: ValidationOutcome, b: ValidationOutcome): boolean {
  if (a.weak.length !== b.weak.length) return a.weak.length < b.weak.length;
  return (overallFidelity(a.results as never) ?? -1) > (overallFidelity(b.results as never) ?? -1);
}

/** Seconds to wait before a transient job failure is retried: 30s, 60s, 120s… (max 15 min). */
export function retryBackoffSeconds(attempts: number): number {
  return Math.min(30 * 2 ** Math.max(0, attempts - 1), 15 * 60);
}
