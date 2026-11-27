// The agency library worker: claims queued jobs and runs them.
//
// The run-library-worker edge function calls /api/agency/worker every minute
// (the same pattern as run-agents → /api/run-agent/cron). Each call queues
// the audit sweep, then claims jobs until its time budget runs out. A job
// that outlives the call keeps running in the background and heartbeats, so
// a multi-hour archive unpack is fine.

import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { runAnalyze } from "@/lib/agency/analyze";
import { runAudit, scheduleAuditSweep } from "@/lib/agency/audit";
import { runAutoList } from "@/lib/agency/autoList";
import { runConnectorSync, runIngestRemote } from "@/lib/agency/connectors";
import { runIngestUpload, runUnpackArchive } from "@/lib/agency/ingest";
import {
  bumpImport,
  claimJobs,
  completeJob,
  failJob,
  finalizeImport,
  heartbeatJob,
  INGEST_KINDS,
  type LibraryJob,
  type LibraryJobKind,
} from "@/lib/agency/jobs";
import { withTimeout } from "@/lib/agency/timeouts";
import { keepRescoreCredits, rescoreReservation } from "@/lib/agency/rescoreBillingRules";
import { refundCreditReservation, settleCreditReservation } from "@/lib/credits";
import { runBriefJob, runMatchJob } from "@/lib/campaigns/agents";
import { runPreviewJob } from "@/lib/campaigns/deliveries";
import { runPostJob } from "@/lib/campaigns/posts";
import { runReleaseJob } from "@/lib/campaigns/release";
import { runStorefrontJob } from "@/lib/campaigns/storefront";
import { campaignJobFailed, scheduleCampaignSweep } from "@/lib/campaigns/sweep";

const HANDLERS: Record<LibraryJobKind, (job: LibraryJob) => Promise<Record<string, unknown>>> = {
  ingest_upload: runIngestUpload,
  unpack_archive: runUnpackArchive,
  connector_sync: runConnectorSync,
  ingest_remote: runIngestRemote,
  analyze: runAnalyze,
  audit: runAudit,
  auto_list: runAutoList,
  campaign_brief: runBriefJob,
  campaign_match: runMatchJob,
  campaign_preview: runPreviewJob,
  campaign_release: runReleaseJob,
  campaign_storefront: runStorefrontJob,
  campaign_post: runPostJob,
};

// One server process runs at most this many jobs at once, however many
// worker calls overlap — ffmpeg and model calls are heavy.
const MAX_ACTIVE_JOBS = Math.max(1, Number(process.env.KAIZORA_LIBRARY_MAX_JOBS ?? 4));
let activeJobs = 0;

const HEARTBEAT_MS = 30_000;

// A job that hangs keeps heartbeating, so nothing else would ever notice it.
// Past its limit it fails and the queue retries it. Ingest, unpack and audit
// jobs can rightly run for hours on a large library, so they have no limit.
const JOB_TIME_LIMIT_MS: Partial<Record<LibraryJobKind, number>> = {
  analyze: 20 * 60_000,
  campaign_brief: 10 * 60_000,
  campaign_match: 10 * 60_000,
  campaign_storefront: 15 * 60_000,
};

export interface WorkerSummary {
  worker: string;
  auditsQueued: number;
  campaignSweep?: Record<string, number>;
  claimed: number;
  done: number;
  retrying: number;
  failed: number;
}

/** Leave a failed job's trace where people will look for it. */
async function recordFinalFailure(job: LibraryJob, error: unknown): Promise<void> {
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
  switch (job.kind) {
    case "analyze":
      await supabaseAdmin
        .from("library_assets")
        .update({ status: "failed", status_detail: message })
        .eq("id", job.library_asset_id ?? "");
      break;
    case "auto_list":
      await supabaseAdmin
        .from("library_assets")
        .update({ listing_status: "failed", listing_note: message })
        .eq("id", job.library_asset_id ?? "");
      break;
    case "ingest_upload":
      await bumpImport(job.import_id, { discovered: 1, failed: 1 });
      break;
    case "ingest_remote":
    case "unpack_archive":
      await bumpImport(job.import_id, { failed: 1 });
      break;
    case "connector_sync":
      await supabaseAdmin
        .from("library_imports")
        .update({ status: "failed", error: message, completed_at: new Date().toISOString() })
        .eq("id", job.import_id ?? "");
      break;
    case "audit":
      break;
    default:
      await campaignJobFailed(job, message);
  }
}

/**
 * A re-score paid for through MCP or the CLI (requestPaidAnalysis): its held credits are kept when a score
 * came back and refunded when none did or the analysis failed for good. Never throws: the job is already done.
 */
async function finishPaidRescore(job: LibraryJob, outcome: "keep" | "refund"): Promise<void> {
  const reservationId = job.kind === "analyze" ? rescoreReservation(job.payload) : null;
  if (!reservationId) return;
  try {
    if (outcome === "keep") await settleCreditReservation(reservationId);
    else await refundCreditReservation(reservationId, "the re-score returned no score");
  } catch (error) {
    console.error(`[agency/worker] analyze job ${job.id}: could not ${outcome} the re-score credits`, error);
  }
}

async function runJob(job: LibraryJob, summary: WorkerSummary): Promise<void> {
  const beat = setInterval(() => {
    heartbeatJob(job.id).catch(() => undefined);
  }, HEARTBEAT_MS);
  const label = `[agency/worker] ${job.kind} job ${job.id}`;
  const started = Date.now();
  const elapsed = () => `${((Date.now() - started) / 1000).toFixed(1)}s`;
  console.log(`${label} started (attempt ${job.attempts} of ${job.max_attempts})`);

  try {
    const limit = JOB_TIME_LIMIT_MS[job.kind];
    const work = HANDLERS[job.kind](job);
    const result = limit
      ? await withTimeout(work, limit, `Didn't finish within ${limit / 60_000} minutes.`)
      : await work;
    await completeJob(job, result);
    summary.done += 1;
    console.log(`${label} done in ${elapsed()}`);
    await finishPaidRescore(job, keepRescoreCredits(result) ? "keep" : "refund");
  } catch (error) {
    console.error(`${label} failed after ${elapsed()}`, error);
    const outcome = await failJob(job, error);
    if (outcome === "failed") {
      summary.failed += 1;
      await recordFinalFailure(job, error).catch(() => undefined);
      await finishPaidRescore(job, "refund");
    } else {
      summary.retrying += 1;
    }
  } finally {
    clearInterval(beat);
    if (INGEST_KINDS.has(job.kind)) {
      await finalizeImport(job.import_id).catch(() => undefined);
    }
  }
}

/** Touched on every wake-up, so the Agents view can spot a scheduler that stopped. */
async function recordHeartbeat(summary: Partial<WorkerSummary> = {}) {
  await supabaseAdmin
    .from("library_worker_heartbeat")
    .upsert({ id: 1, last_run_at: new Date().toISOString(), last_summary: summary }, { onConflict: "id" })
    .then(({ error }) => {
      if (error) console.error("[agency/worker] heartbeat failed", error.message);
    });
}

export async function runLibraryWorker(options: {
  budgetMs: number;
  /** The scheduled run queues the audit sweep; an on-demand kick skips it. */
  sweep?: boolean;
}): Promise<WorkerSummary> {
  const summary: WorkerSummary = {
    worker: `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`,
    auditsQueued: 0,
    claimed: 0,
    done: 0,
    retrying: 0,
    failed: 0,
  };
  const deadline = Date.now() + options.budgetMs;
  await recordHeartbeat();

  if (options.sweep !== false) {
    summary.auditsQueued = await scheduleAuditSweep().catch((error) => {
      console.error("[agency/worker] audit sweep failed", error);
      return 0;
    });
    summary.campaignSweep = await scheduleCampaignSweep().catch((error) => {
      console.error("[agency/worker] campaign sweep failed", error);
      return {};
    });
  }

  const lane = async () => {
    while (Date.now() < deadline && activeJobs < MAX_ACTIVE_JOBS) {
      activeJobs += 1;
      try {
        const [job] = await claimJobs(summary.worker, 1);
        if (!job) return;
        summary.claimed += 1;
        await runJob(job, summary);
      } finally {
        activeJobs -= 1;
      }
    }
  };

  const lanes = Math.max(0, MAX_ACTIVE_JOBS - activeJobs);
  await Promise.all(Array.from({ length: lanes }, lane));
  return summary;
}
