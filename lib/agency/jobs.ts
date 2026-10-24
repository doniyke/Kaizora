// The library job queue (see 20261002_enterprise_agency_library.sql).
//
// Jobs are rows; workers claim them with SKIP LOCKED, heartbeat while they
// run, and either finish them or put them back with a backoff.

import { supabaseAdmin } from "@/lib/supabaseServer";

export type LibraryJobKind =
  | "ingest_upload"
  | "unpack_archive"
  | "connector_sync"
  | "ingest_remote"
  | "analyze"
  | "audit"
  | "auto_list"
  | CampaignJobKind;

/** The campaign agents run on the same queue (see 20261024_kaizora_campaigns.sql). */
export type CampaignJobKind =
  | "campaign_brief"
  | "campaign_match"
  | "campaign_preview"
  | "campaign_release"
  | "campaign_storefront"
  | "campaign_post";

/** The agency library's own kinds — what its Agents view and stats count. */
export const LIBRARY_JOB_KINDS = [
  "ingest_upload",
  "unpack_archive",
  "connector_sync",
  "ingest_remote",
  "analyze",
  "audit",
  "auto_list",
] as const;

export interface LibraryJob {
  id: number;
  owner_id: string;
  import_id: string | null;
  library_asset_id: string | null;
  campaign_id?: string | null;
  dedupe_key?: string | null;
  kind: LibraryJobKind;
  payload: Record<string, unknown>;
  status: "queued" | "running" | "done" | "failed" | "cancelled";
  priority: number;
  attempts: number;
  max_attempts: number;
  run_after: string;
  locked_by: string | null;
  result: Record<string, unknown> | null;
  last_error: string | null;
}

/** Lower runs first: a fresh upload never waits behind a full-library re-audit. */
export const JOB_PRIORITY: Record<LibraryJobKind, number> = {
  connector_sync: 10,
  ingest_upload: 20,
  unpack_archive: 20,
  ingest_remote: 30,
  analyze: 50,
  auto_list: 60,
  audit: 200,
  // A brand or creator is waiting on these.
  campaign_brief: 15,
  campaign_match: 15,
  campaign_preview: 25,
  campaign_release: 15,
  campaign_post: 5,
  campaign_storefront: 150,
};

/** Ingest jobs carry an import id so the import knows when it is finished. */
export const INGEST_KINDS = new Set<LibraryJobKind>([
  "ingest_upload",
  "unpack_archive",
  "connector_sync",
  "ingest_remote",
]);

export interface NewJob {
  owner_id: string;
  kind: LibraryJobKind;
  import_id?: string | null;
  library_asset_id?: string | null;
  campaign_id?: string | null;
  /** One pending job per kind and key (a submission's preview, a post). */
  dedupe_key?: string | null;
  payload?: Record<string, unknown>;
  priority?: number;
  run_after?: string;
  max_attempts?: number;
}

/**
 * A failure that will not go away on retry — an unsupported file, a missing
 * object, a model that refuses the asset. The job fails at once instead of
 * using its remaining attempts.
 */
export class PermanentJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentJobError";
  }
}

const ENQUEUE_BATCH = 500;

/** Returns how many were actually queued — re-queueing a pending asset job is a no-op. */
export async function enqueueJobs(jobs: NewJob[]): Promise<number> {
  let queued = 0;
  for (let i = 0; i < jobs.length; i += ENQUEUE_BATCH) {
    const batch = jobs.slice(i, i + ENQUEUE_BATCH).map((job) => ({
      ...job,
      priority: job.priority ?? JOB_PRIORITY[job.kind],
    }));
    const { data, error } = await supabaseAdmin.rpc("enqueue_library_jobs", {
      p_jobs: batch,
    });
    if (error) throw new Error(`Could not queue library jobs: ${error.message}`);
    queued += Number(data ?? 0);
  }
  return queued;
}

export async function claimJobs(worker: string, limit: number): Promise<LibraryJob[]> {
  const { data, error } = await supabaseAdmin.rpc("claim_library_jobs", {
    p_worker: worker,
    p_limit: limit,
  });
  if (error) throw new Error(`Could not claim library jobs: ${error.message}`);
  return (data ?? []) as LibraryJob[];
}

export async function heartbeatJob(jobId: number): Promise<void> {
  await supabaseAdmin
    .from("library_jobs")
    .update({ heartbeat_at: new Date().toISOString() })
    .eq("id", jobId)
    .eq("status", "running");
}

/** Progress a long job can resume from if its worker dies (archive entry index, listing cursor). */
export async function checkpointJob(jobId: number, result: Record<string, unknown>): Promise<void> {
  await supabaseAdmin
    .from("library_jobs")
    .update({ result, heartbeat_at: new Date().toISOString() })
    .eq("id", jobId);
}

export async function completeJob(
  job: LibraryJob,
  result: Record<string, unknown> | null = null,
): Promise<void> {
  await supabaseAdmin
    .from("library_jobs")
    .update({
      status: "done",
      result: result ?? job.result,
      finished_at: new Date().toISOString(),
      locked_by: null,
      last_error: null,
    })
    .eq("id", job.id);
}

/** Back off 1, 4, 16… minutes; give up after max_attempts or on a permanent error. */
export async function failJob(job: LibraryJob, error: unknown): Promise<"retrying" | "failed"> {
  const message = error instanceof Error ? error.message : String(error);
  const permanent = error instanceof PermanentJobError || (error as Error)?.name === "ModelConfigurationError" || (error as Error)?.name === "ModelRefusalError";
  const giveUp = permanent || job.attempts >= job.max_attempts;

  await supabaseAdmin
    .from("library_jobs")
    .update(
      giveUp
        ? {
            status: "failed",
            last_error: message.slice(0, 2000),
            finished_at: new Date().toISOString(),
            locked_by: null,
          }
        : {
            status: "queued",
            last_error: message.slice(0, 2000),
            run_after: new Date(Date.now() + 4 ** (job.attempts - 1) * 60_000).toISOString(),
            locked_by: null,
            locked_at: null,
            heartbeat_at: null,
          },
    )
    .eq("id", job.id);

  return giveUp ? "failed" : "retrying";
}

export async function bumpImport(
  importId: string | null | undefined,
  counts: {
    discovered?: number;
    ingested?: number;
    duplicate?: number;
    skipped?: number;
    failed?: number;
    bytes?: number;
  },
): Promise<void> {
  if (!importId) return;
  await supabaseAdmin.rpc("bump_library_import", {
    p_import_id: importId,
    p_discovered: counts.discovered ?? 0,
    p_ingested: counts.ingested ?? 0,
    p_duplicate: counts.duplicate ?? 0,
    p_skipped: counts.skipped ?? 0,
    p_failed: counts.failed ?? 0,
    p_bytes: counts.bytes ?? 0,
  });
}

export async function finalizeImport(importId: string | null | undefined): Promise<void> {
  if (!importId) return;
  await supabaseAdmin.rpc("finalize_library_import", { p_import_id: importId });
}
