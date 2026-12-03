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
import { getActionCost, refundCreditReservation, settleCreditReservationPartial } from "@/lib/credits";
import { creditsToKeep, fallbackCreditsToKeep, type RemixEstimate } from "@/lib/remix/billingRules";
import { KLING_LIKENESS_FALLBACK, KLING_REFERENCE_ENDPOINT } from "@/lib/remix/klingRules";
import { remixOutputActionKey } from "@/lib/remix/pricing";
import { referenceVideoActionKey } from "@/lib/remix/referenceVideoPricing";
import { planFromWords, type Blueprint } from "@/lib/remix/blueprintRules";
import { getGenerator } from "@/lib/remix/generation";
import { REMIX_OUTPUTS_BUCKET, storeRemixOutput } from "@/lib/remix/outputStorage";
import { validateRemixOutput } from "@/lib/remix/consistency";
import { storageFileUrl } from "@/lib/remix/storageUrls";
import { missingReferenceMessage, type FailureReference } from "@/lib/remix/failureRules";
import { glitchCorrection, planCorrection } from "@/lib/remix/correction";
import { budgetMakingDetail, editRetryElements, editSource, editingDetail, hasSpokenLines } from "@/lib/remix/videoEditRules";
import { modelReferences } from "@/lib/remix/sheetRules";
import { maybeRunOutputRetention } from "@/lib/remix/retention";
import { autoShapes, autoStills } from "@/lib/remix/variants";
import { rememberOutcome } from "@/lib/remix/agentMemory";
import { weakNote } from "@/lib/remix/agentMemoryRules";
import { overallFidelity } from "@/lib/remix/checkRules";
import { FalCancelledError, FalTimeCapError, type FalRunHooks } from "@/lib/remix/falRun";
import { jobDeadline, timeCapMessage } from "@/lib/remix/timeCapRules";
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
};


/**
 * What the same video costs at Standard (its length, resolution and reference-video seconds), or
 * null when Standard has no price for it: a Premium video Kling made instead of Seedance is charged
 * this (billingRules.fallbackCreditsToKeep).
 */
async function standardPriceOf(blueprint: Blueprint, estimate: RemixEstimate): Promise<number | null> {
  const out = blueprint.output;
  if (out.type !== "video" || out.quality === "budget" || out.quality === "standard") return null;
  let key: string;
  try {
    key = remixOutputActionKey({ ...out, quality: "standard" });
  } catch {
    return null;
  }
  const base = await getActionCost(key);
  if (!(base > 0)) return null;
  const snapshot = estimate as RemixEstimate & { candidates?: number; referenceVideoSeconds?: number };
  const secs = snapshot.referenceVideoSeconds ?? 0;
  const refCredits = secs > 0 ? Math.ceil(secs * (await getActionCost(referenceVideoActionKey("standard")))) : 0;
  return (base + refCredits) * (snapshot.candidates ?? 1);
}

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
  run: (stepId: string | null) => Promise<T>,
  describe?: (result: T) => Record<string, unknown>,
  input?: Record<string, unknown>,
): Promise<T> {
  const { data: step } = await supabaseAdmin
    .from("remix_job_steps")
    .insert({ job_id: jobId, kind, attempt: attempt + 1, status: "running", input: input ?? null })
    .select("id")
    .single();
  try {
    const result = await run(step?.id ?? null);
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

/**
 * Paid provider requests this job already submitted (on an earlier run that crashed or lost
 * contact), by name, so a re-run picks them up instead of paying for the same work again.
 */
async function submittedRequests(jobId: string): Promise<Map<string, string>> {
  const { data } = await supabaseAdmin
    .from("remix_job_steps")
    .select("output, started_at")
    .eq("job_id", jobId)
    .eq("kind", "generate")
    .order("started_at", { ascending: true });
  const byKey = new Map<string, string>();
  for (const row of data ?? []) {
    const requests = (row.output as { fal_requests?: Record<string, { endpoint: string; id: string }> } | null)?.fal_requests;
    for (const [key, request] of Object.entries(requests ?? {})) if (request?.id) byKey.set(key, request.id);
  }
  return byKey;
}
/** How long a job may keep improving its result before the best try is shown. */
export const JOB_TIME_BUDGET_MS = 8 * 60_000;

/** When this job first ran (its earliest step), or null on its first run. */
async function firstStartedAt(jobId: string): Promise<number | null> {
  const { data } = await supabaseAdmin
    .from("remix_job_steps")
    .select("started_at")
    .eq("job_id", jobId)
    .order("started_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  const at = data?.started_at ? Date.parse(data.started_at as string) : NaN;
  return Number.isFinite(at) ? at : null;
}

async function processJob(job: RemixJobRow): Promise<void> {
  // A generation may run 30 minutes from its first start, re-runs included (timeCapRules.ts).
  const deadline = jobDeadline(await firstStartedAt(job.id).catch(() => null), Date.now());
  let quality: string | undefined;
  const stopped = async () => {
    const { data } = await supabaseAdmin.from("remix_jobs").select("status").eq("id", job.id).maybeSingle();
    return data?.status === "cancelled";
  };
  const heartbeat = setInterval(() => {
    void updateJob(job.id, { heartbeat_at: new Date().toISOString() });
  }, HEARTBEAT_MS);
  // Every finished render (Charles 2026-11-12: "Why are we being charged by Fal when nothing is
  // rendered"): stopped while it is being checked, the render already paid for is still kept.
  const made: Array<{ path: string; validation: ValidationOutcome | null }> = [];
  let keepOnStop: (() => Promise<void>) | null = null;

  try {
    const { data: bp, error: bpError } = await supabaseAdmin
      .from("remix_blueprints")
      .select("blueprint, billing_snapshot")
      .eq("id", job.blueprint_id)
      .single();
    if (bpError || !bp) throw new PermanentRemixError("The blueprint for this job is missing.");
    const blueprint = bp.blueprint as Blueprint;
    const estimate = bp.billing_snapshot as RemixEstimate;
    quality = blueprint.output.type === "audio" ? undefined : blueprint.output.quality;
    // Re-run after its time was already up (a restart, a retry later): nothing more is sent to fal.
    if (Date.now() > deadline) throw new FalTimeCapError(null);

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
    // Only the references the plan was made from (its sources): the creator may have left some out.
    const planned = new Set((blueprint.sources ?? []).map((s) => s.referenceId));
    // A plan made with no elements is made from the words alone, even if elements were added since.
    const used = planFromWords(blueprint) ? [] : planned.size ? (refs || []).filter((r) => planned.has(r.id)) : refs || [];
    // An element with a sheet is sent as its sheet and first picture (sheetRules.ts).
    const references = await Promise.all(
      modelReferences(used).map(async (r) => ({
        id: r.id,
        role: r.role,
        position: r.position,
        media: r.media_type,
        durationSeconds: r.duration_seconds,
        dna: r.dna,
        url: await referenceUrl({ id: r.id, role: r.role, position: r.position, media: r.media_type }, r.storage_bucket, r.storage_path),
      })),
    );

    // The next clip of a video: the earlier clip's file, whose last frame it starts from.
    let continueFromUrl: string | null = null;
    if (blueprint.continueFrom && blueprint.output.type === "video") {
      const { data: source, error: sourceError } = await supabaseAdmin
        .from("remix_versions")
        .select("output_path")
        .eq("id", blueprint.continueFrom.versionId)
        .eq("project_id", job.project_id)
        .eq("owner_id", job.owner_id)
        .maybeSingle();
      if (sourceError) throw new Error(sourceError.message);
      if (!source) throw new PermanentRemixError("The clip this video continues from was deleted. Choose another clip to continue from.");
      continueFromUrl = await storageFileUrl(REMIX_OUTPUTS_BUCKET, source.output_path, 60 * 60);
      if (!continueFromUrl) throw new Error("The clip this video continues from could not be opened.");
    }

    const editing = blueprint.output.type === "video" && !continueFromUrl && !!editSource(references, blueprint.output.duration, hasSpokenLines(blueprint.texts), blueprint.output.sound);
    // Stopped after a render finished: the best one is kept as a version (credits were already refunded).
    keepOnStop = async () => {
      if (!made.length) return;
      const checked = made.filter((m) => m.validation);
      const best = checked.length
        ? checked.reduce((a, b) => (b.validation!.weak.length < a.validation!.weak.length ? b : a))
        : made[made.length - 1];
      const { error } = await supabaseAdmin.from("remix_versions").insert({
        project_id: job.project_id,
        owner_id: job.owner_id,
        parent_version_id: job.parent_version_id,
        job_id: job.id,
        blueprint_id: job.blueprint_id,
        media_type: outputKind,
        output_path: best.path,
        validation: best.validation?.results ?? null,
        label: campaignVersionLabel(blueprint.campaign) ?? autoVersionLabel(blueprint.instruction),
      });
      if (error) throw new Error(error.message);
      await updateJob(job.id, { status_detail: "Stopped. What was already made is kept as a version; your credits were refunded." });
    };
    let versionId: string | null = null;
    let lastValidation: Record<string, unknown> | null = null;
    let lastModel: string | null = null;
    // Tries made, and those Kling made because Seedance refused the face (charged at Standard).
    let generated = 0;
    let madeOnKling = 0;
    // Each try's backup models, kept with its stored file so every version shows only its own (§8).
    const fallbacksByUrl = new Map<string, string[]>();
    // What made each try (model, pictures given, a note), kept with its stored file like the backups above.
    const madeByUrl = new Map<string, NonNullable<Awaited<ReturnType<typeof generator>>["made"]>>();
    // Requests an earlier run of this job already paid for (falRun.ts).
    const earlier = job.attempts > 1 ? await submittedRequests(job.id) : new Map<string, string>();
    const result = await runRemixPipeline(
      {
        setStatus: async (status: JobStatus, detail: string) => {
          if (await stopped()) throw new JobStoppedError("Stopped by the creator.");
          // A clip edit, or any Budget video, says how long it usually takes, so it isn't stopped as "stuck".
          const out = blueprint.output;
          const shown =
            status !== "running" || out.type !== "video"
              ? detail
              : editing
                ? editingDetail(Math.min(out.duration, references.find((r) => r.media === "video")?.durationSeconds ?? out.duration), out.quality)
                : out.quality === "budget"
                  ? budgetMakingDetail(out.duration)
                  : detail;
          await updateJob(job.id, { status, status_detail: shown, heartbeat_at: new Date().toISOString() });
        },
        generate: (attempt, strategy) => {
          // Every paid request is saved on this step the moment it is submitted.
          const falRequests: Record<string, { endpoint: string; id: string }> = {};
          return recordStep(
            job.id,
            "generate",
            attempt,
            async (stepId) => {
              const fal: FalRunHooks = {
                resume: (key) => earlier.get(key) ?? null,
                submitted: async (key, endpoint, id) => {
                  falRequests[key] = { endpoint, id };
                  if (stepId) await supabaseAdmin.from("remix_job_steps").update({ output: { fal_requests: falRequests } }).eq("id", stepId);
                },
                stopped,
                deadline,
              };
              const r = await generator({ userId: job.owner_id, blueprint, references, attempt, strategy, fal, continueFromUrl });
              generated += 1;
              // Only a whole video Kling made (not a Premium clip edit joined to a Kling continuation).
              if (r.model === KLING_REFERENCE_ENDPOINT && r.fallbackFrom?.includes(KLING_LIKENESS_FALLBACK)) madeOnKling += 1;
              if (r.fallbackFrom?.length) fallbacksByUrl.set(r.outputUrl, r.fallbackFrom);
              if (r.made) madeByUrl.set(r.outputUrl, r.made);
              lastModel = r.model ?? null;
              return r;
            },
            (r) => ({
              provider: r.provider,
              model: r.model,
              cost_usd: r.costUsd ?? null,
              output: { fal_requests: falRequests, ...(r.fallbackFrom ? { fallback_from: r.fallbackFrom } : {}), ...(r.made ? { made: r.made } : {}) },
            }),
            { attempt: attempt + 1, correction: strategy },
          );
        },
        store: (outputUrl, attempt) =>
          recordStep(job.id, "store", attempt, async () => {
            const stored = await storeRemixOutput(job.owner_id, outputUrl, outputKind);
            made.push({ path: stored.path, validation: null });
            return { path: stored.path };
          }, (stored) => ({ output: { path: stored.path, fallback_from: fallbacksByUrl.get(outputUrl) ?? [], ...(madeByUrl.has(outputUrl) ? { made: madeByUrl.get(outputUrl) } : {}) } })),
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
                references: used.map((r) => ({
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
          ).then((outcome) => {
            const item = made.find((m) => m.path === path);
            if (item) item.validation = outcome;
            return outcome;
          }),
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

    const premiumKeep = creditsToKeep(estimate, result.retriesUsed);
    // Every try was made by Kling because Seedance refused the face: the Standard price, not Premium.
    const atStandard = generated > 0 && madeOnKling === generated;
    const keep = atStandard
      ? fallbackCreditsToKeep(premiumKeep, await standardPriceOf(blueprint, estimate).catch(() => null))
      : premiumKeep;
    // Stopped at the very end: stopJob already refunded, so nothing is charged.
    if (await stopped()) throw new JobStoppedError("Stopped by the creator.");
    await settleCreditReservationPartial(job.credit_reservation_id, keep);
    const ready = result.passed ? "Ready" : "Ready — some checks came back weak (see the ratings)";
    await updateJob(job.id, {
      status: "done",
      status_detail: keep < premiumKeep ? `${ready}. Made at Standard quality (Premium couldn't use this face), so you paid the Standard price` : ready,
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
    // Already refunded and marked by stopJob: nothing more to do. A fal request cancelled
    // because of the stop (still queued, never billed) ends the same way.
    if (error instanceof JobStoppedError || error instanceof FalCancelledError) {
      if (keepOnStop) await keepOnStop().catch((e) => console.error("[remix/worker] could not keep the render on stop", e instanceof Error ? e.message : e));
      await rememberOutcome(job.id, { status: "failed", fidelity: null, versionId: null, note: "stopped by the creator" }).catch(() => {});
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    const permanent = error instanceof PermanentRemixError;

    // Past the time limit: not run again. Refunded, and the creator is told why.
    if (error instanceof FalTimeCapError || Date.now() > deadline) {
      await refundCreditReservation(job.credit_reservation_id, "remix job ran past its time limit");
      await rememberOutcome(job.id, { status: "failed", fidelity: null, versionId: null, note: "ran past the time limit" }).catch(() => {});
      await updateJob(job.id, {
        status: "failed",
        status_detail: timeCapMessage(quality),
        error: message.slice(0, 500),
        charged_credits: 0,
        finished_at: new Date().toISOString(),
        locked_by: null,
      });
      return;
    }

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
