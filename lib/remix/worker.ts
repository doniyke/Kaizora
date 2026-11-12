// The remix job worker: claims queued jobs and runs the pipeline.
//
// Same design as the agency library worker: /api/remix/worker is called by
// the run-remix-worker cron (every minute) and kicked right after a job is
// created. Jobs are claimed with SKIP LOCKED, heartbeat while running, and a
// stalled job is put back by claim_remix_jobs.

import { randomUUID } from "node:crypto";
import { campaignVersionLabel } from "@/lib/remix/campaignRules";
import { DEFAULT_PROJECT_TITLE, autoProjectTitle, autoVersionLabel } from "@/lib/remix/versionLabel";
import { hostname } from "node:os";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { refundCreditReservation, settleCreditReservationPartial } from "@/lib/credits";
import { creditsToKeep, type RemixEstimate } from "@/lib/remix/billingRules";
import type { Blueprint } from "@/lib/remix/blueprintRules";
import { getGenerator } from "@/lib/remix/generation";
import { storeRemixOutput } from "@/lib/remix/outputStorage";
import { validateRemixOutput } from "@/lib/remix/consistency";
import { storageFileUrl } from "@/lib/remix/storageUrls";
import { missingReferenceMessage, type FailureReference } from "@/lib/remix/failureRules";
import { glitchCorrection, planCorrection } from "@/lib/remix/correction";
import { editRetryElements, editSource, hasSpokenLines } from "@/lib/remix/videoEditRules";
import { modelReferences } from "@/lib/remix/sheetRules";
import { maybeRunOutputRetention } from "@/lib/remix/retention";
import { autoShapes, autoStills } from "@/lib/remix/variants";
import { rememberOutcome } from "@/lib/remix/agentMemory";
import { weakNote } from "@/lib/remix/agentMemoryRules";
import { overallFidelity } from "@/lib/remix/checkRules";
import {
  PermanentRemixError,
  retryBackoffSeconds,
  runRemixPipeline,
  type JobStatus,
  type ValidationOutcome,
} from "@/lib/remix/pipeline";

const HEARTBEAT_MS = 30_000;
const MAX_ACTIVE_JOBS = Math.max(1, Number(process.env.KAIZORA_REMIX_MAX_JOBS ?? 3));
/** How long a worker run keeps starting queued jobs as running ones end (the cron covers the rest). */
const DRAIN_MS = 15 * 60 * 1000;
let activeJobs = 0;

type RemixJobRow = {
  id: string;
  project_id: string;
  owner_id: string;
  blueprint_id: string;
  parent_version_id: string | null;
  attempts: number;
  max_attempts: number;
  credit_reservation_id: string | null;
  /** When the creator asked for it: the hard limit counts from here, across restarts. */
  created_at?: string | null;
};


async function updateJob(id: string, patch: Record<string, unknown>) {
  const { error } = await supabaseAdmin.from("remix_jobs").update(patch).eq("id", id);
  if (error) console.error("[remix/worker] job update failed", { id, error: error.message });
}

async function referenceUrl(ref: FailureReference, bucket: string, path: string): Promise<string> {
  const url = await storageFileUrl(bucket, path);
  if (url) return url;
  // A deleted file will never come back: fail once and name it, instead of retrying.
  // exists() is false only on a 400/404 from storage; network trouble throws and stays retryable.
  const exists = await supabaseAdmin.storage.from(bucket).exists(path).then((r) => r.data, () => null);
  if (exists === false) throw new PermanentRemixError(missingReferenceMessage(ref));
  throw new Error("Could not prepare a reference for generation.");
}

async function recordStep<T>(
  jobId: string,
  kind: "generate" | "store" | "validate",
  attempt: number,
  run: () => Promise<T>,
  describe?: (result: T) => Record<string, unknown>,
  input?: Record<string, unknown>,
): Promise<T> {
  const { data: step } = await supabaseAdmin
    .from("remix_job_steps")
    .insert({ job_id: jobId, kind, attempt: attempt + 1, status: "running", input: input ?? null })
    .select("id")
    .single();
  try {
    const result = await run();
    if (step) {
      await supabaseAdmin
        .from("remix_job_steps")
        .update({ status: "done", finished_at: new Date().toISOString(), ...(describe ? describe(result) : {}) })
        .eq("id", step.id);
    }
    return result;
  } catch (error) {
    if (step) {
      await supabaseAdmin
        .from("remix_job_steps")
        .update({
          status: "failed",
          finished_at: new Date().toISOString(),
          error: (error instanceof Error ? error.message : String(error)).slice(0, 500),
        })
        .eq("id", step.id);
    }
    throw error;
  }
}

/** The creator stopped the job (jobs.ts stopJob): it was refunded and marked there; the worker just quits. */
class JobStoppedError extends Error {}
/** How long a job may keep improving its result before the best try is shown. */
export const JOB_TIME_BUDGET_MS = 8 * 60_000;
/**
 * The system finds the error and aborts the build itself (Charles 2026-11-12: "The system needs to be
 * able to identify an error and abort the build"): a job past this, counted from the request and across
 * server restarts, is stopped and refunded, never started again; one model call past its own limit too.
 */
export const JOB_HARD_LIMIT_MS = 15 * 60_000;
export const GENERATION_TIMEOUT_MS = 10 * 60_000;
export const TOO_LONG_MESSAGE = "Stopped automatically: it was taking too long. Your credits were refunded.";

/** The work, or a permanent failure once it runs past `ms` (the job is then refunded, not retried). */
function withLimit<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new PermanentRemixError(message)), ms);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

async function processJob(job: RemixJobRow): Promise<void> {
  const requested = job.created_at ? new Date(job.created_at).getTime() : Date.now();
  const overLimit = () => Date.now() - requested > JOB_HARD_LIMIT_MS;
  // Brought back after a restart but already too old: refunded, not run (and paid for) again.
  if (overLimit()) {
    await refundCreditReservation(job.credit_reservation_id, "remix job over its time limit");
    await updateJob(job.id, {
      status: "failed", status_detail: TOO_LONG_MESSAGE, error: "over the job time limit",
      charged_credits: 0, finished_at: new Date().toISOString(), locked_by: null,
    });
    await rememberOutcome(job.id, { status: "failed", fidelity: null, versionId: null, note: "over the time limit" }).catch(() => {});
    return;
  }
  const stopped = async () => {
    const { data } = await supabaseAdmin.from("remix_jobs").select("status").eq("id", job.id).maybeSingle();
    return data?.status === "cancelled";
  };
  const heartbeat = setInterval(() => {
    void updateJob(job.id, { heartbeat_at: new Date().toISOString() });
  }, HEARTBEAT_MS);

  try {
    const { data: bp, error: bpError } = await supabaseAdmin
      .from("remix_blueprints")
      .select("blueprint, billing_snapshot")
      .eq("id", job.blueprint_id)
      .single();
    if (bpError || !bp) throw new PermanentRemixError("The blueprint for this job is missing.");
    const blueprint = bp.blueprint as Blueprint;
    const estimate = bp.billing_snapshot as RemixEstimate;

    const outputKind = blueprint.output.type;
    const generator = getGenerator(outputKind);
    if (!generator) {
      throw new PermanentRemixError("Project image generation is not available yet.");
    }

    const { data: refs, error: refsError } = await supabaseAdmin
      .from("remix_references")
      .select("id, role, position, media_type, duration_seconds, storage_bucket, storage_path, dna")
      .eq("project_id", job.project_id)
      .order("position", { ascending: true });
    if (refsError) throw new Error(refsError.message);
    // An element with a sheet is sent as its sheet and first picture (sheetRules.ts).
    const references = await Promise.all(
      modelReferences(refs || []).map(async (r) => ({
        id: r.id,
        role: r.role,
        position: r.position,
        media: r.media_type,
        durationSeconds: r.duration_seconds,
        dna: r.dna,
        url: await referenceUrl({ id: r.id, role: r.role, position: r.position, media: r.media_type }, r.storage_bucket, r.storage_path),
      })),
    );

    const editing = blueprint.output.type === "video" && !!editSource(references, blueprint.output.duration, hasSpokenLines(blueprint.texts), blueprint.output.sound);
    let versionId: string | null = null;
    let lastValidation: Record<string, unknown> | null = null;
    let lastModel: string | null = null;
    // Each try's backup models, kept with its stored file so every version shows only its own (§8).
    const fallbacksByUrl = new Map<string, string[]>();
    const result = await runRemixPipeline(
      {
        setStatus: async (status: JobStatus, detail: string) => {
          if (await stopped()) throw new JobStoppedError("Stopped by the creator.");
          if (overLimit()) throw new PermanentRemixError(TOO_LONG_MESSAGE);
          await updateJob(job.id, { status, status_detail: detail, heartbeat_at: new Date().toISOString() });
        },
        generate: (attempt, strategy) =>
          recordStep(
            job.id,
            "generate",
            attempt,
            async () => {
              // A model call that hangs is cut off: the job is refunded instead of waiting forever.
              const r = await withLimit(generator({ userId: job.owner_id, blueprint, references, attempt, strategy }), GENERATION_TIMEOUT_MS, TOO_LONG_MESSAGE);
              if (r.fallbackFrom?.length) fallbacksByUrl.set(r.outputUrl, r.fallbackFrom);
              lastModel = r.model ?? null;
              return r;
            },
            (r) => ({ provider: r.provider, model: r.model, cost_usd: r.costUsd ?? null, ...(r.fallbackFrom ? { output: { fallback_from: r.fallbackFrom } } : {}) }),
            { attempt: attempt + 1, correction: strategy },
          ),
        store: (outputUrl, attempt) =>
          recordStep(job.id, "store", attempt, async () => {
            const stored = await storeRemixOutput(job.owner_id, outputUrl, outputKind);
            return { path: stored.path };
          }, (stored) => ({ output: { path: stored.path, fallback_from: fallbacksByUrl.get(outputUrl) ?? [] } })),
        // AI visual checks (+ face match once a provider is configured).
        // Checker failures report "not_evaluated", never a made-up result.
        validate: (path, attempt) =>
          recordStep(
            job.id,
            "validate",
            attempt,
            (): Promise<ValidationOutcome> =>
              validateRemixOutput({
                blueprint,
                outputPath: path,
                references: (refs || []).map((r) => ({
                  role: r.role,
                  position: r.position,
                  // The checks pick the source track (audio) and pictures (image/video) by media.
                  media: r.media_type,
                  dna: r.dna as never,
                  storage_bucket: r.storage_bucket,
                  storage_path: r.storage_path,
                })),
              }),
            (outcome) => ({ output: { passed: outcome.passed, weak: outcome.weak } }),
          ),
        // Bounded by maxRetries in the pipeline; only kept elements are corrected.
        // An edited video is retried only for the people/products put in (videoEditRules.ts).
        // A clear motion glitch also gets a fresh take (correction.ts); small softness is only shown.
        planCorrection: (weak, _attempt, validation) =>
          planCorrection(editing ? editRetryElements(weak) : weak, Object.keys(blueprint.preserve || {})) ??
          (blueprint.output.type === "video" ? glitchCorrection(validation?.results) : null),
        // The best try, plus any other try that passed every check (pipeline.ts): those
        // first, best-effort; the best one last, so it is the newest and the one on screen.
        createVersion: async ({ path, validation, best }) => {
          if (await stopped()) throw new JobStoppedError("Stopped by the creator.");
          const { data, error } = await supabaseAdmin
            .from("remix_versions")
            .insert({
              project_id: job.project_id,
              owner_id: job.owner_id,
              parent_version_id: job.parent_version_id,
              job_id: job.id,
              blueprint_id: job.blueprint_id,
              media_type: outputKind,
              output_path: path,
              validation: validation.results,
              // A campaign variant is named after its set and value; any other result after its prompt.
              label: campaignVersionLabel(blueprint.campaign) ?? autoVersionLabel(blueprint.instruction),
            })
            .select("id")
            .single();
          if (!best) return { versionId: data?.id ?? "" };
          if (error || !data) throw new Error(`Version insert failed: ${error?.message}`);
          versionId = data.id;
          lastValidation = validation.results as Record<string, unknown>;
          return { versionId: data.id };
        },
      },
      { maxRetries: estimate.maxRetries ?? 0, candidates: (estimate as { candidates?: number }).candidates ?? 1, timeBudgetMs: JOB_TIME_BUDGET_MS },
    );

    const keep = creditsToKeep(estimate, result.retriesUsed);
    // Stopped at the very end: stopJob already refunded, so nothing is charged.
    if (await stopped()) throw new JobStoppedError("Stopped by the creator.");
    await settleCreditReservationPartial(job.credit_reservation_id, keep);
    await updateJob(job.id, {
      status: "done",
      status_detail: result.passed ? "Ready" : "Ready — some checks came back weak (see the ratings)",
      auto_retries_used: result.retriesUsed,
      charged_credits: keep,
      finished_at: new Date().toISOString(),
      locked_by: null,
      error: null,
    });
    // An untitled project is named after its first request (best-effort; never renames a chosen name).
    const title = autoProjectTitle(blueprint.instruction);
    if (title) {
      await supabaseAdmin.from("remix_projects").update({ title }).eq("id", job.project_id).eq("title", DEFAULT_PROJECT_TITLE).then(() => undefined, () => undefined);
    }
    await rememberOutcome(job.id, {
      status: result.passed ? "done" : "weak",
      fidelity: overallFidelity(lastValidation as never),
      versionId,
      model: lastModel,
      // What was weakest, so the next brief writes that part more exactly.
      note: result.passed ? null : weakNote(lastValidation as never),
    });
    if (versionId && outputKind !== "audio") {
      await autoStills(job.owner_id, job.project_id, versionId);
      await autoShapes(job.owner_id, job.project_id, versionId);
    }
  } catch (error) {
    // Already refunded and marked by stopJob: nothing more to do.
    if (error instanceof JobStoppedError) {
      await rememberOutcome(job.id, { status: "failed", fidelity: null, versionId: null, note: "stopped by the creator" }).catch(() => {});
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    const permanent = error instanceof PermanentRemixError;

    if (!permanent && job.attempts < job.max_attempts) {
      // Transient (provider timeout, network): try the whole job again later.
      // The reservation stays in place until the job finally settles.
      await updateJob(job.id, {
        status: "queued",
        status_detail: "Temporary problem — retrying shortly",
        run_after: new Date(Date.now() + retryBackoffSeconds(job.attempts) * 1000).toISOString(),
        locked_by: null,
        error: message.slice(0, 500),
      });
      return;
    }

    await refundCreditReservation(job.credit_reservation_id, "remix job failed");
    await rememberOutcome(job.id, { status: "failed", fidelity: null, versionId: null, note: message });
    await updateJob(job.id, {
      status: "failed",
      status_detail: permanent ? message : "Generation failed. Your credits were refunded.",
      error: message.slice(0, 500),
      charged_credits: 0,
      finished_at: new Date().toISOString(),
      locked_by: null,
    });
  } finally {
    clearInterval(heartbeat);
  }
}

export type RemixWorkerSummary = { worker: string; claimed: number };

/** Claims and runs jobs until the time budget is used or the queue is empty. */
export async function runRemixWorker({ budgetMs }: { budgetMs: number }): Promise<RemixWorkerSummary> {
  const worker = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
  const deadline = Date.now() + budgetMs;
  const running: Promise<void>[] = [];
  let claimed = 0;
  // Claims one queued job and starts it; false when none is waiting (or the claim failed).
  const claimOne = async (): Promise<boolean> => {
    const { data, error } = await supabaseAdmin.rpc("claim_remix_jobs", {
      p_worker: worker,
      p_limit: 1,
    });
    if (error) {
      console.error("[remix/worker] claim failed", error.message);
      return false;
    }
    const job = (data as RemixJobRow[] | null)?.[0];
    if (!job) return false;
    claimed += 1;
    activeJobs += 1;
    const run: Promise<void> = processJob(job).finally(() => {
      activeJobs -= 1;
      running.splice(running.indexOf(run), 1);
    });
    running.push(run);
    return true;
  };

  while (Date.now() < deadline && activeJobs < MAX_ACTIVE_JOBS) {
    if (!(await claimOne())) break;
  }

  // When a job ends, the next queued one starts here (a 6-shot set doesn't wait for the cron tick),
  // for as long as this run may keep going.
  const drainUntil = Date.now() + DRAIN_MS;
  while (running.length) {
    await Promise.race(running).catch(() => undefined);
    while (Date.now() < drainUntil && activeJobs < MAX_ACTIVE_JOBS) {
      if (!(await claimOne())) break;
    }
  }

  // Housekeeping: drop expired unsaved results (at most hourly per process).
  try {
    await maybeRunOutputRetention();
  } catch (error) {
    console.error("[remix/worker] retention failed", error);
  }
  return { worker, claimed };
}
