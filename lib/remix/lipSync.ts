import { fal } from "@fal-ai/client";
import { logFalUsage } from "@/lib/ai/genUsage";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { getActionCost, refundCreditReservation, reserveCredits, settleCreditReservation } from "@/lib/credits";
import { ProjectError } from "@/lib/remix/projects";
import { REMIX_OUTPUTS_BUCKET } from "@/lib/remix/outputStorage";
import { storageFileUrl } from "@/lib/remix/storageUrls";
import { fetchWithLimit } from "@/lib/remix/safeFetch";
import { expectMedia } from "@/lib/remix/fileSniff";
import { probeDurationSeconds, videoSoundtrack } from "@/lib/remix/videoFrames";
import { releaseStorageLock, takeStorageLock } from "@/lib/remix/storageLock";
import { stemSource, type StemSource, type StemTarget } from "@/lib/remix/stems";
import { addProjectToolVersion, addToolVersion } from "@/lib/remix/toolVersions";
import {
  LIP_SYNC_ACTION_KEY,
  LIP_SYNC_BACKGROUND_MS,
  LIP_SYNC_FILE,
  LIP_SYNC_LABEL,
  LIP_SYNC_MODEL,
  LIP_SYNC_NOTE,
  LIP_SYNC_POLL_MS,
  LIP_SYNC_RUN_FILE,
  LIP_SYNC_STILL_RUNNING,
  LIP_SYNC_WAIT_MS,
  MAX_LIP_SYNC_SECONDS,
  buildLipSyncInput,
  lipSyncCostUsd,
  lipSyncCredits,
  lipSyncFolder,
  lipSyncPath,
  lipSyncRunLost,
  parseLipSyncOutput,
  parseLipSyncRun,
  type LipSyncRun,
} from "@/lib/remix/lipSyncRules";

const MAX_VIDEO_BYTES = 200 * 1024 * 1024;

let configured = false;
function ensureConfigured() {
  if (!configured) {
    fal.config({ credentials: process.env.FAL_AI_KEY! });
    configured = true;
  }
}

async function storedLipSync(ownerId: string, key: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).list(lipSyncFolder(ownerId, key));
  if (error) throw new Error(error.message);
  if (!(data || []).some((f) => f.name === LIP_SYNC_FILE)) return null;
  return storageFileUrl(REMIX_OUTPUTS_BUCKET, lipSyncPath(ownerId, key));
}

async function videoSource(userId: string, target: StemTarget, checkRights: boolean): Promise<StemSource> {
  const source = await stemSource(userId, target, checkRights, "audio_or_video");
  if (source.mediaType !== "video") throw new ProjectError(422, "Lip sync works on videos.");
  return source;
}

/** The video's own length, measured the same way when it is priced and when it is charged. */
async function measuredSeconds(v: StemSource): Promise<{ video: Buffer; seconds: number }> {
  const { data: blob, error } = await supabaseAdmin.storage.from(v.bucket).download(v.path);
  if (error || !blob) throw new ProjectError(410, `This ${v.noun === "result" ? "result" : "clip"}'s file is no longer available.`);
  if (blob.size > MAX_VIDEO_BYTES) throw new ProjectError(413, "This video is too large to lip sync.");
  const video = Buffer.from(await blob.arrayBuffer());
  const seconds = await probeDurationSeconds(video).catch(() => null);
  if (!seconds) throw new ProjectError(422, "The length of this video could not be read.");
  if (seconds > MAX_LIP_SYNC_SECONDS + 0.5) throw new ProjectError(413, `Lip sync works on videos up to ${MAX_LIP_SYNC_SECONDS} seconds long.`);
  return { video, seconds };
}

// ── The run on fal, written down before it is waited for (lipSyncRules.ts) ──

const runFile = (folder: string) => `${folder}/${LIP_SYNC_RUN_FILE}`;

async function readRun(folder: string): Promise<LipSyncRun | null> {
  const { data, error } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).download(runFile(folder));
  if (error || !data) return null;
  return parseLipSyncRun(await data.text());
}

async function writeRun(folder: string, run: LipSyncRun): Promise<void> {
  const { error } = await supabaseAdmin.storage
    .from(REMIX_OUTPUTS_BUCKET)
    .upload(runFile(folder), Buffer.from(JSON.stringify(run)), { contentType: "application/json", upsert: true });
  if (error) throw new Error(`The run could not be written down: ${error.message}`);
}

async function clearRun(folder: string): Promise<void> {
  await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).remove([runFile(folder)]).then(() => undefined, () => undefined);
}

/**
 * Waits on a fal run until it finishes (its video saved, "saved") or `until` passes ("running": it goes
 * on at fal and is picked up by the next ask). Throws when fal says the run failed.
 */
async function awaitRun(v: StemSource, run: LipSyncRun, until: number): Promise<"saved" | "running"> {
  ensureConfigured();
  for (;;) {
    const status = await fal.queue.status(LIP_SYNC_MODEL, { requestId: run.requestId });
    if (status.status === "COMPLETED") break;
    if (Date.now() + LIP_SYNC_POLL_MS > until) return "running";
    await new Promise((r) => setTimeout(r, LIP_SYNC_POLL_MS));
  }
  const res = await fal.queue.result(LIP_SYNC_MODEL, { requestId: run.requestId });
  const parsed = parseLipSyncOutput(res.data);
  if (!parsed.ok) throw new Error(parsed.error);
  const { buffer } = await fetchWithLimit(parsed.url, MAX_VIDEO_BYTES);
  if (!expectMedia(buffer, "video")) throw new Error("The lip-synced video is not a valid video file.");
  const { error } = await supabaseAdmin.storage
    .from(REMIX_OUTPUTS_BUCKET)
    .upload(lipSyncPath(v.ownerId, v.key), buffer, { contentType: "video/mp4", upsert: true });
  if (error) throw new Error(`Upload failed: ${error.message}`);
  return "saved";
}

/** The fixed video saved: the credits held for it are kept, the run is crossed out, and it becomes a version. */
async function settleRun(userId: string, target: StemTarget, v: StemSource, run: LipSyncRun, resumed = false) {
  await settleCreditReservation(run.reservationId);
  await clearRun(lipSyncFolder(v.ownerId, v.key));
  void logFalUsage(LIP_SYNC_MODEL, { user_id: userId, feature: LIP_SYNC_ACTION_KEY, cost_usd: lipSyncCostUsd(run.seconds) });
  const url = await storedLipSync(v.ownerId, v.key);
  // A result's fixed copy becomes a version under it; an uploaded clip's becomes a version of the project.
  const version_id = !url
    ? null
    : v.noun === "result"
      ? await addToolVersion({ ownerId: v.ownerId, sourceVersionId: v.key, url, mediaType: "video", label: LIP_SYNC_LABEL })
      : await addProjectToolVersion({ ownerId: v.ownerId, projectId: target.projectId, url, mediaType: "video", label: LIP_SYNC_LABEL });
  // Picked up from an earlier ask: those credits were taken then, nothing now.
  return { url, version_id, charged: run.reservationId && !resumed ? run.credits : 0, note: LIP_SYNC_NOTE };
}

/** Runs this server is finishing after it answered (by fal request id): asked again, they say "running". */
const finishing = new Set<string>();

/**
 * Keeps waiting on a run after the request has answered "running" (the server is long-running, on
 * Railway): saves its video, keeps the credits and adds the version, or returns the credits if fal
 * fails. If this server stops first, the run is still written down and the next ask picks it up.
 */
function finishInBackground(userId: string, target: StemTarget, v: StemSource, run: LipSyncRun, resumed: boolean): void {
  if (finishing.has(run.requestId)) return;
  finishing.add(run.requestId);
  void (async () => {
    try {
      if ((await awaitRun(v, run, Date.now() + LIP_SYNC_BACKGROUND_MS)) === "saved") await settleRun(userId, target, v, run, resumed);
    } catch (error) {
      console.error("[remix/lip-sync] background run failed", { message: error instanceof Error ? error.message : String(error) });
      await dropRun(v, run, "remix lip sync failed");
    } finally {
      finishing.delete(run.requestId);
    }
  })();
}

/** What a request answers while its run goes on (no new charge for a run picked up again). */
const stillRunning = (run: LipSyncRun, resumed: boolean) => ({ url: null, version_id: null, running: true, charged: resumed ? 0 : run.reservationId ? run.credits : 0, note: LIP_SYNC_STILL_RUNNING });

/** A failed or lost run: its credits go back and it is crossed out, so a new one can start. */
async function dropRun(v: StemSource, run: LipSyncRun, reason: string): Promise<void> {
  await refundCreditReservation(run.reservationId, reason);
  await clearRun(lipSyncFolder(v.ownerId, v.key));
}

/**
 * The lip-synced copy already made for a video result or clip, and what one costs for this video. A run
 * still on fal costs nothing more (asking again picks it up).
 */
export async function getLipSync(userId: string, target: StemTarget) {
  const source = await videoSource(userId, target, false);
  const url = await storedLipSync(source.ownerId, source.key);
  if (url) return { url, credits: 0, note: LIP_SYNC_NOTE };
  const run = await readRun(lipSyncFolder(source.ownerId, source.key));
  if (run && !lipSyncRunLost(run, Date.now())) return { url: null, credits: 0, running: true, note: LIP_SYNC_STILL_RUNNING };
  const { seconds } = await measuredSeconds(source);
  return { url: null, credits: lipSyncCredits(await getActionCost(LIP_SYNC_ACTION_KEY), seconds), note: LIP_SYNC_NOTE };
}

const busyUsers = new Set<string>();

/**
 * Redraws the mouths of a video result or an uploaded clip to its own sound (rights re-checked, as for
 * a remix). Made once per source: asking again returns the stored copy free. Credits are reserved
 * first and refunded if anything fails. A run that is still on fal when this request has waited long
 * enough is left running (409 "still running") and picked up, uncharged, by the next ask.
 */
export async function createLipSync(userId: string, target: StemTarget, expectedCredits?: number) {
  if (busyUsers.has(userId)) throw new ProjectError(429, "A lip sync is still running. Try again when it finishes.");
  busyUsers.add(userId);
  try {
    const v = await videoSource(userId, target, true);
    const existing = await storedLipSync(v.ownerId, v.key);
    if (existing) return { url: existing, charged: 0, note: LIP_SYNC_NOTE };

    const folder = lipSyncFolder(v.ownerId, v.key);
    if (!(await takeStorageLock(REMIX_OUTPUTS_BUCKET, folder, ".lock"))) {
      throw new ProjectError(409, "This video's lip sync is already running. It will appear when ready; you won't be charged twice.");
    }
    try {
      const finished = await storedLipSync(v.ownerId, v.key);
      if (finished) return { url: finished, charged: 0, note: LIP_SYNC_NOTE };
      return await syncLocked(userId, target, v, expectedCredits);
    } finally {
      await releaseStorageLock(REMIX_OUTPUTS_BUCKET, folder, ".lock");
    }
  } finally {
    busyUsers.delete(userId);
  }
}

async function syncLocked(userId: string, target: StemTarget, v: StemSource, expectedCredits?: number) {
  const until = Date.now() + LIP_SYNC_WAIT_MS;
  const folder = lipSyncFolder(v.ownerId, v.key);

  // A run started by an earlier request (cut off, or still going): picked up, never paid for again.
  const earlier = await readRun(folder);
  if (earlier) {
    if (lipSyncRunLost(earlier, Date.now())) {
      await dropRun(v, earlier, "remix lip sync lost");
    } else if (finishing.has(earlier.requestId)) {
      return stillRunning(earlier, true);
    } else {
      try {
        if ((await awaitRun(v, earlier, until)) === "running") {
          finishInBackground(userId, target, v, earlier, true);
          return stillRunning(earlier, true);
        }
        return await settleRun(userId, target, v, earlier, true);
      } catch (error) {
        console.error("[remix/lip-sync] earlier run failed", { message: error instanceof Error ? error.message : String(error) });
        await dropRun(v, earlier, "remix lip sync failed");
        throw new ProjectError(502, `Lip sync failed.${earlier.reservationId ? " Your credits were refunded." : ""}`);
      }
    }
  }

  const { video, seconds } = await measuredSeconds(v);
  const sound = await videoSoundtrack(video);
  if (!sound || sound.length < 2000) throw new ProjectError(422, "This video has no sound for the lips to follow.");

  // Priced on the measured length: the card showed the planned one, so a different price is asked again.
  const cost = lipSyncCredits(await getActionCost(LIP_SYNC_ACTION_KEY), seconds);
  if (expectedCredits !== undefined && expectedCredits !== cost) {
    throw new ProjectError(409, "The price changed. Ask the agent to price the lip sync again.");
  }
  const reservation = await reserveCredits(userId, LIP_SYNC_ACTION_KEY, cost, "Remix lip sync");
  if (!reservation.success) throw new ProjectError(402, reservation.error);

  let run: LipSyncRun | null = null;
  try {
    const videoUrl = await storageFileUrl(v.bucket, v.path, 60 * 60);
    if (!videoUrl) throw new Error("Video link failed.");
    ensureConfigured();
    const audioUrl = await fal.storage.upload(new Blob([new Uint8Array(sound)], { type: "audio/mpeg" }));
    const queued = await fal.queue.submit(LIP_SYNC_MODEL, { input: buildLipSyncInput(videoUrl, audioUrl) as never });
    run = { requestId: queued.request_id, reservationId: reservation.reservationId, credits: cost, seconds, startedAt: Date.now() };
    // Written down before the wait: if this request is cut off, the next ask finds the run.
    await writeRun(folder, run);
    if ((await awaitRun(v, run, until)) === "running") {
      // Still on fal: the credits stay held for it, and this server saves the video when it's done.
      finishInBackground(userId, target, v, run, false);
      return stillRunning(run, false);
    }
  } catch (error) {
    console.error("[remix/lip-sync] failed", { message: error instanceof Error ? error.message : String(error) });
    await refundCreditReservation(reservation.reservationId, "remix lip sync failed");
    if (run) await clearRun(folder);
    throw new ProjectError(502, `Lip sync failed.${reservation.reservationId ? " Your credits were refunded." : ""}`);
  }
  return settleRun(userId, target, v, run);
}
