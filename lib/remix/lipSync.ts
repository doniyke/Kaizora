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
  LIP_SYNC_FILE,
  LIP_SYNC_LABEL,
  LIP_SYNC_MODEL,
  LIP_SYNC_NOTE,
  MAX_LIP_SYNC_SECONDS,
  buildLipSyncInput,
  lipSyncCostUsd,
  lipSyncCredits,
  lipSyncFolder,
  lipSyncPath,
  parseLipSyncOutput,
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

/** The lip-synced copy already made for a video result or clip, and what one costs for this video. */
export async function getLipSync(userId: string, target: StemTarget) {
  const source = await videoSource(userId, target, false);
  const url = await storedLipSync(source.ownerId, source.key);
  if (url) return { url, credits: 0, note: LIP_SYNC_NOTE };
  const { seconds } = await measuredSeconds(source);
  return { url: null, credits: lipSyncCredits(await getActionCost(LIP_SYNC_ACTION_KEY), seconds), note: LIP_SYNC_NOTE };
}

const busyUsers = new Set<string>();

/**
 * Redraws the mouths of a video result or an uploaded clip to its own sound (rights re-checked, as for
 * a remix). Made once per source: asking again returns the stored copy free. Credits are reserved
 * first and refunded if anything fails.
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

  try {
    const videoUrl = await storageFileUrl(v.bucket, v.path, 60 * 60);
    if (!videoUrl) throw new Error("Video link failed.");
    ensureConfigured();
    const audioUrl = await fal.storage.upload(new Blob([new Uint8Array(sound)], { type: "audio/mpeg" }));
    const res = await fal.subscribe(LIP_SYNC_MODEL, { input: buildLipSyncInput(videoUrl, audioUrl) as never, logs: false });
    const parsed = parseLipSyncOutput(res.data);
    if (!parsed.ok) throw new Error(parsed.error);
    const { buffer } = await fetchWithLimit(parsed.url, MAX_VIDEO_BYTES);
    if (!expectMedia(buffer, "video")) throw new Error("The lip-synced video is not a valid video file.");
    const { error } = await supabaseAdmin.storage
      .from(REMIX_OUTPUTS_BUCKET)
      .upload(lipSyncPath(v.ownerId, v.key), buffer, { contentType: "video/mp4", upsert: true });
    if (error) throw new Error(`Upload failed: ${error.message}`);
  } catch (error) {
    console.error("[remix/lip-sync] failed", { message: error instanceof Error ? error.message : String(error) });
    await refundCreditReservation(reservation.reservationId, "remix lip sync failed");
    throw new ProjectError(502, `Lip sync failed.${reservation.reservationId ? " Your credits were refunded." : ""}`);
  }

  await settleCreditReservation(reservation.reservationId);
  void logFalUsage(LIP_SYNC_MODEL, { user_id: userId, feature: LIP_SYNC_ACTION_KEY, cost_usd: lipSyncCostUsd(seconds) });
  const url = await storedLipSync(v.ownerId, v.key);
  // A result's fixed copy becomes a version under it; an uploaded clip's becomes a version of the project.
  const version_id = !url
    ? null
    : v.noun === "result"
      ? await addToolVersion({ ownerId: v.ownerId, sourceVersionId: v.key, url, mediaType: "video", label: LIP_SYNC_LABEL })
      : await addProjectToolVersion({ ownerId: v.ownerId, projectId: target.projectId, url, mediaType: "video", label: LIP_SYNC_LABEL });
  return { url, version_id, charged: reservation.reservationId ? cost : 0, note: LIP_SYNC_NOTE };
}
