import { supabaseAdmin } from "@/lib/supabaseServer";
import { refundCreditReservation, reserveCredits } from "@/lib/credits";
import { ProjectError, assertUuid } from "@/lib/remix/projects";
import { lookupRemixRights } from "@/lib/remix/rights";
import type { RemixEstimate } from "@/lib/remix/billingRules";
import { planFromWords } from "@/lib/remix/blueprintRules";
import { JOB_LOCK_WINDOW_MS, ONE_AT_A_TIME_MESSAGE, UNFINISHED_JOB_STATUSES, mustWait, type RunningJob } from "@/lib/remix/jobLockRules";

const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,100}$/;

/** Columns the creator may see about a job (no lock/worker internals). */
const PUBLIC_JOB_COLUMNS =
  "id, project_id, blueprint_id, parent_version_id, status, status_detail, attempts, auto_retries_used, reserved_credits, charged_credits, error, created_at, finished_at";

/**
 * Re-checks rights on every reference right before money is reserved. A plan made with no elements
 * (`fromWords`) needs none; a plan made with elements still needs them all there.
 */
async function assertReferencesUsable(userId: string, projectId: string, fromWords = false) {
  const { data: refs, error } = await supabaseAdmin
    .from("remix_references")
    .select("id, source_asset_id, ownership, rights_confirmed, dna_status")
    .eq("project_id", projectId);
  if (error) throw new Error(error.message);
  if (fromWords) return;
  if (!refs || refs.length === 0) throw new ProjectError(422, "Add at least one reference.");

  for (const ref of refs) {
    if (ref.ownership === "external" && !ref.rights_confirmed) {
      throw new ProjectError(422, "Confirm your rights to every uploaded reference.");
    }
    if (ref.source_asset_id) {
      const lookup = await lookupRemixRights(userId, ref.source_asset_id);
      if (!lookup.found || !lookup.rights.canRemix) {
        throw new ProjectError(403, "You no longer have remix rights to one of the references.");
      }
    }
  }
}

/** The jobs still being made in a project, recent enough to hold it (lib/remix/jobLockRules.ts). */
async function runningJobs(projectId: string): Promise<RunningJob[]> {
  const { data, error } = await supabaseAdmin
    .from("remix_jobs")
    .select("idempotency_key, created_at")
    .eq("project_id", projectId)
    .in("status", [...UNFINISHED_JOB_STATUSES])
    .gte("created_at", new Date(Date.now() - JOB_LOCK_WINDOW_MS).toISOString());
  if (error) throw new Error(error.message);
  return (data ?? []) as RunningJob[];
}

/** Refuses a new job while another is being made in the project: one generation at a time. */
export async function assertNothingRunning(projectId: string, idempotencyKey: string) {
  if (mustWait(await runningJobs(projectId), idempotencyKey, Date.now())) throw new ProjectError(409, ONE_AT_A_TIME_MESSAGE);
}

/**
 * Creates (or returns the existing) job for an approved blueprint and reserves
 * its credits. The same idempotency key always maps to the same job, so a
 * double click or a retried request never charges twice.
 */
export async function createJob(
  userId: string,
  projectId: string,
  input: { blueprintId?: unknown; idempotencyKey?: unknown; parentVersionId?: unknown },
) {
  const pid = assertUuid(projectId, "project id");
  const blueprintId = assertUuid(input.blueprintId, "blueprint id");
  if (typeof input.idempotencyKey !== "string" || !IDEMPOTENCY_KEY.test(input.idempotencyKey)) {
    throw new ProjectError(400, "Invalid idempotency key.");
  }
  const idempotencyKey = input.idempotencyKey;
  const parentVersionId =
    input.parentVersionId === undefined || input.parentVersionId === null
      ? null
      : assertUuid(input.parentVersionId, "parent version id");

  const existing = await findJobByKey(userId, idempotencyKey);
  if (existing) return { job: existing, created: false };

  const { data: blueprint, error: bpError } = await supabaseAdmin
    .from("remix_blueprints")
    .select("id, project_id, owner_id, estimated_credits, billing_snapshot, blueprint")
    .eq("id", blueprintId)
    .maybeSingle();
  if (bpError) throw new Error(bpError.message);
  if (!blueprint || blueprint.owner_id !== userId || blueprint.project_id !== pid) {
    throw new ProjectError(404, "Blueprint not found.");
  }

  if (parentVersionId) {
    const { data: parent } = await supabaseAdmin
      .from("remix_versions")
      .select("id, project_id, owner_id")
      .eq("id", parentVersionId)
      .maybeSingle();
    if (!parent || parent.owner_id !== userId || parent.project_id !== pid) {
      throw new ProjectError(404, "Parent version not found.");
    }
  }

  // One generation at a time (Charles 2026-11-23), checked before any credits are held.
  await assertNothingRunning(pid, idempotencyKey);
  await assertReferencesUsable(userId, pid, planFromWords(blueprint.blueprint));

  const snapshot = blueprint.billing_snapshot as RemixEstimate & { actionKey?: string };
  const reservation = await reserveCredits(
    userId,
    snapshot.actionKey || "remix_image",
    blueprint.estimated_credits,
    "Remix — Image Generation",
  );
  if (!reservation.success) {
    throw new ProjectError(402, reservation.error);
  }

  const { data: job, error } = await supabaseAdmin
    .from("remix_jobs")
    .insert({
      project_id: pid,
      owner_id: userId,
      blueprint_id: blueprint.id,
      parent_version_id: parentVersionId,
      idempotency_key: idempotencyKey,
      status: "queued",
      status_detail: "Waiting to start",
      credit_reservation_id: reservation.reservationId,
      reserved_credits: blueprint.estimated_credits,
    })
    .select(PUBLIC_JOB_COLUMNS)
    .single();

  if (error) {
    // Lost a race with the same key: give the credits back, return that job.
    await refundCreditReservation(reservation.reservationId, "duplicate request");
    const raced = await findJobByKey(userId, idempotencyKey);
    if (raced) return { job: raced, created: false };
    throw new Error(error.message);
  }
  return { job, created: true };
}

async function findJobByKey(userId: string, key: string) {
  const { data, error } = await supabaseAdmin
    .from("remix_jobs")
    .select(PUBLIC_JOB_COLUMNS)
    .eq("owner_id", userId)
    .eq("idempotency_key", key)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

/** A job and (when finished) its version, for polling when Realtime is unavailable. */
export async function getJob(userId: string, jobId: string) {
  const { data: job, error } = await supabaseAdmin
    .from("remix_jobs")
    .select(`${PUBLIC_JOB_COLUMNS}, owner_id`)
    .eq("id", assertUuid(jobId, "job id"))
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!job || job.owner_id !== userId) throw new ProjectError(404, "Job not found.");

  const { data: version } = await supabaseAdmin
    .from("remix_versions")
    .select("id, output_path, validation, parent_version_id, created_at")
    .eq("job_id", job.id)
    // Every try is a version; the best is saved last, so the newest is the one to show.
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { owner_id, ...publicJob } = job;
  return { job: publicJob, version: version ?? null };
}

/** A job that is still queued or running. */
const UNFINISHED = UNFINISHED_JOB_STATUSES;

/**
 * Stops a job the creator no longer wants (Charles 2026-11-12: "This has been building nonstop for
 * 20 mins ... How can I stop it"). It is marked stopped and its credits come back at once; the
 * worker sees it before its next step and quits without making a version. A model call already
 * running at the provider finishes there, but nothing new starts.
 */
export async function stopJob(userId: string, jobId: string) {
  const { data: job, error } = await supabaseAdmin
    .from("remix_jobs")
    .select("id, owner_id, status, credit_reservation_id")
    .eq("id", assertUuid(jobId, "job id"))
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!job || job.owner_id !== userId) throw new ProjectError(404, "Job not found.");
  if (!(UNFINISHED as readonly string[]).includes(job.status)) return { stopped: false, status: job.status as string };
  // Only an unfinished job is stopped, so a job that just finished keeps its result and charge.
  const { data: stopped, error: stopError } = await supabaseAdmin
    .from("remix_jobs")
    .update({ status: "cancelled", status_detail: "Stopped. Your credits were refunded.", charged_credits: 0, finished_at: new Date().toISOString(), locked_by: null })
    .eq("id", job.id)
    .in("status", UNFINISHED as unknown as string[])
    .select("id")
    .maybeSingle();
  if (stopError) throw new Error(stopError.message);
  if (!stopped) return { stopped: false, status: "done" };
  await refundCreditReservation(job.credit_reservation_id, "remix job stopped by the creator");
  return { stopped: true, status: "cancelled" };
}
