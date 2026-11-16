import { fal } from "@fal-ai/client";
import { logFalUsage } from "@/lib/ai/genUsage";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { getActionCost, refundCreditReservation, reserveCredits, settleCreditReservation } from "@/lib/credits";
import { ProjectError } from "@/lib/remix/projects";
import { REMIX_OUTPUTS_BUCKET } from "@/lib/remix/outputStorage";
import { storageFileUrl } from "@/lib/remix/storageUrls";
import { fetchWithLimit } from "@/lib/remix/safeFetch";
import { expectMedia } from "@/lib/remix/fileSniff";
import { probeDurationSeconds } from "@/lib/remix/videoFrames";
import { releaseStorageLock, takeStorageLock } from "@/lib/remix/storageLock";
import { stemSource, type StemSource, type StemTarget } from "@/lib/remix/stems";
import { addToolVersion } from "@/lib/remix/toolVersions";
import {
  MAX_VOICE_CLEAN_SECONDS,
  VOICE_CLEAN_ACTION_KEY,
  VOICE_CLEAN_FILE,
  VOICE_CLEAN_MODEL,
  VOICE_CLEAN_NOTE,
  buildIsolationInput,
  parseIsolationOutput,
  voiceCleanFolder,
  voiceCleanPath,
} from "@/lib/remix/voiceCleanRules";

const MAX_AUDIO_BYTES = 100 * 1024 * 1024;

let configured = false;
function ensureConfigured() {
  if (!configured) {
    fal.config({ credentials: process.env.FAL_AI_KEY! });
    configured = true;
  }
}

async function storedClean(ownerId: string, key: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).list(voiceCleanFolder(ownerId, key));
  if (error) throw new Error(error.message);
  if (!(data || []).some((f) => f.name === VOICE_CLEAN_FILE)) return null;
  return storageFileUrl(REMIX_OUTPUTS_BUCKET, voiceCleanPath(ownerId, key));
}

/** The cleaned voice already made for a result or reference, and the price (0 until the superadmin sets one). */
export async function getVoiceClean(userId: string, target: StemTarget) {
  const source = await stemSource(userId, target, false);
  return { url: await storedClean(source.ownerId, source.key), credits: await getActionCost(VOICE_CLEAN_ACTION_KEY), note: VOICE_CLEAN_NOTE };
}

const busyUsers = new Set<string>();

/**
 * Cleans the voice of an audio result or reference (rights re-checked, as for
 * a remix). Made once per source: asking again returns the stored file free.
 */
export async function createVoiceClean(userId: string, target: StemTarget) {
  if (busyUsers.has(userId)) throw new ProjectError(429, "A voice cleanup is still running. Try again when it finishes.");
  busyUsers.add(userId);
  try {
    const v = await stemSource(userId, target, true);
    const existing = await storedClean(v.ownerId, v.key);
    if (existing) return { url: existing, charged: 0, note: VOICE_CLEAN_NOTE };

    const folder = voiceCleanFolder(v.ownerId, v.key);
    if (!(await takeStorageLock(REMIX_OUTPUTS_BUCKET, folder, ".lock"))) {
      throw new ProjectError(409, "This voice is already being cleaned. It will appear here when ready; you won't be charged twice.");
    }
    try {
      const finished = await storedClean(v.ownerId, v.key);
      if (finished) return { url: finished, charged: 0, note: VOICE_CLEAN_NOTE };
      return await cleanLocked(userId, v);
    } finally {
      await releaseStorageLock(REMIX_OUTPUTS_BUCKET, folder, ".lock");
    }
  } finally {
    busyUsers.delete(userId);
  }
}

async function cleanLocked(userId: string, v: StemSource) {
  const { data: blob, error: downloadError } = await supabaseAdmin.storage.from(v.bucket).download(v.path);
  if (downloadError || !blob) throw new ProjectError(410, `This ${v.noun}'s file is no longer available.`);
  if (blob.size > MAX_AUDIO_BYTES) throw new ProjectError(413, `This ${v.noun} is too large to clean.`);
  const seconds = await probeDurationSeconds(Buffer.from(await blob.arrayBuffer())).catch(() => null);
  if (!seconds) throw new ProjectError(422, "The length of this audio could not be read.");
  if (seconds > MAX_VOICE_CLEAN_SECONDS) {
    throw new ProjectError(413, `Voice cleanup works on audio up to ${MAX_VOICE_CLEAN_SECONDS / 60} minutes long.`);
  }

  const cost = await getActionCost(VOICE_CLEAN_ACTION_KEY);
  const reservation = await reserveCredits(userId, VOICE_CLEAN_ACTION_KEY, cost, "Remix voice cleanup");
  if (!reservation.success) throw new ProjectError(402, reservation.error);

  try {
    const sourceUrl = await storageFileUrl(v.bucket, v.path);
    if (!sourceUrl) throw new Error("Source link failed.");
    ensureConfigured();
    const res = await fal.subscribe(VOICE_CLEAN_MODEL, { input: buildIsolationInput(sourceUrl) as never, logs: false });
    const parsed = parseIsolationOutput(res.data);
    if (!parsed.ok) throw new Error(parsed.error);
    const { buffer } = await fetchWithLimit(parsed.url, MAX_AUDIO_BYTES);
    if (!expectMedia(buffer, "audio")) throw new Error("The cleaned voice is not a valid audio file.");
    const { error } = await supabaseAdmin.storage
      .from(REMIX_OUTPUTS_BUCKET)
      .upload(voiceCleanPath(v.ownerId, v.key), buffer, { contentType: "audio/mpeg", upsert: true });
    if (error) throw new Error(`Upload failed: ${error.message}`);
  } catch (error) {
    console.error("[remix/voice-clean] failed", { message: error instanceof Error ? error.message : String(error) });
    await refundCreditReservation(reservation.reservationId, "remix voice cleanup failed");
    throw new ProjectError(502, `Voice cleanup failed.${reservation.reservationId ? " Your credits were refunded." : ""}`);
  }

  await settleCreditReservation(reservation.reservationId);
  void logFalUsage(VOICE_CLEAN_MODEL, { user_id: userId, feature: VOICE_CLEAN_ACTION_KEY, duration_seconds: seconds });
  const url = await storedClean(v.ownerId, v.key);
  // A result's cleaned voice becomes a version under it; a track's stays with the track (toolVersions.ts).
  const version_id = url && v.noun === "result" ? await addToolVersion({ ownerId: v.ownerId, sourceVersionId: v.key, url, mediaType: "audio", label: "Clean voice" }) : null;
  return { url, version_id, charged: reservation.reservationId ? cost : 0, note: VOICE_CLEAN_NOTE };
}
