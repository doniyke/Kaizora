// Queue a campaign agent's work on the library job queue, and start the
// worker so nobody waits for the scheduler's next minute.

import { enqueueJobs, type CampaignJobKind } from "@/lib/agency/jobs";
import { kickWorker } from "@/lib/agency/kick";

export async function queueCampaignJob(job: {
  kind: CampaignJobKind;
  ownerId: string;
  campaignId: string;
  payload?: Record<string, unknown>;
  /** One pending job of this kind per key — re-queueing is then a no-op. */
  dedupeKey?: string;
  runAfter?: Date;
  maxAttempts?: number;
  /** Start the worker now (inside a request). */
  kick?: boolean;
}): Promise<boolean> {
  const queued = await enqueueJobs([
    {
      owner_id: job.ownerId,
      kind: job.kind,
      campaign_id: job.campaignId,
      dedupe_key: job.dedupeKey ?? null,
      payload: job.payload ?? {},
      run_after: job.runAfter?.toISOString(),
      max_attempts: job.maxAttempts,
    },
  ]);
  if (queued > 0 && job.kick !== false && (!job.runAfter || job.runAfter.getTime() <= Date.now())) {
    kickWorker();
  }
  return queued > 0;
}
