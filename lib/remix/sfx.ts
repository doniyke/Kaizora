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
import {
  MAX_SFX_SECONDS,
  SFX_ACTION_KEY,
  SFX_FILES,
  SFX_MODEL,
  SFX_NOTE,
  buildSamAudioInput,
  parseSamAudioOutput,
  sfxFolder,
  sfxOptionsSchema,
} from "@/lib/remix/sfxRules";

const MAX_AUDIO_BYTES = 100 * 1024 * 1024;

export type SfxResult = { sound: string; soundUrl: string; restUrl: string } | null;

let configured = false;
function ensureConfigured() {
  if (!configured) {
    fal.config({ credentials: process.env.FAL_AI_KEY! });
    configured = true;
  }
}

async function storedSfx(ownerId: string, key: string): Promise<SfxResult> {
  const folder = sfxFolder(ownerId, key);
  const { data, error } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).list(folder);
  if (error) throw new Error(error.message);
  const names = new Set((data || []).map((f) => f.name));
  if (!names.has(SFX_FILES.sound) || !names.has(SFX_FILES.rest) || !names.has(SFX_FILES.info)) return null;
  const { data: info } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).download(`${folder}/${SFX_FILES.info}`);
  const sound = info ? String((JSON.parse(await info.text()) as { sound?: unknown }).sound ?? "") : "";
  const soundUrl = await storageFileUrl(REMIX_OUTPUTS_BUCKET, `${folder}/${SFX_FILES.sound}`);
  const restUrl = await storageFileUrl(REMIX_OUTPUTS_BUCKET, `${folder}/${SFX_FILES.rest}`);
  return soundUrl && restUrl ? { sound, soundUrl, restUrl } : null;
}

/** The latest separation of a result or reference (if any), and the price (0 until the superadmin sets one). */
export async function getSfx(userId: string, target: StemTarget) {
  const source = await stemSource(userId, target, false);
  return { result: await storedSfx(source.ownerId, source.key), credits: await getActionCost(SFX_ACTION_KEY), note: SFX_NOTE };
}

const busyUsers = new Set<string>();

/** Separates the named sound from an audio result or reference (rights re-checked, as for a remix). */
export async function createSfx(userId: string, target: StemTarget, raw: unknown) {
  const parsed = sfxOptionsSchema.safeParse(raw ?? {});
  if (!parsed.success) throw new ProjectError(400, "Describe the sound in 2 to 80 characters, e.g. \"dog barking\".");
  if (busyUsers.has(userId)) throw new ProjectError(429, "A sound separation is still running. Try again when it finishes.");
  busyUsers.add(userId);
  try {
    const v = await stemSource(userId, target, true);
    const folder = sfxFolder(v.ownerId, v.key);
    if (!(await takeStorageLock(REMIX_OUTPUTS_BUCKET, folder, ".lock"))) {
      throw new ProjectError(409, "A sound is already being separated from this audio. It will appear here when ready.");
    }
    try {
      return await separate(userId, v, folder, parsed.data.sound);
    } finally {
      await releaseStorageLock(REMIX_OUTPUTS_BUCKET, folder, ".lock");
    }
  } finally {
    busyUsers.delete(userId);
  }
}

async function separate(userId: string, v: StemSource, folder: string, sound: string) {
  const { data: blob, error: downloadError } = await supabaseAdmin.storage.from(v.bucket).download(v.path);
  if (downloadError || !blob) throw new ProjectError(410, `This ${v.noun}'s file is no longer available.`);
  if (blob.size > MAX_AUDIO_BYTES) throw new ProjectError(413, `This ${v.noun} is too large to separate.`);
  const seconds = await probeDurationSeconds(Buffer.from(await blob.arrayBuffer())).catch(() => null);
  if (!seconds) throw new ProjectError(422, "The length of this audio could not be read.");
  if (seconds > MAX_SFX_SECONDS) throw new ProjectError(413, `Sounds can be separated from audio up to ${MAX_SFX_SECONDS / 60} minutes long.`);

  const cost = await getActionCost(SFX_ACTION_KEY);
  const reservation = await reserveCredits(userId, SFX_ACTION_KEY, cost, "Remix sound separation");
  if (!reservation.success) throw new ProjectError(402, reservation.error);

  try {
    const sourceUrl = await storageFileUrl(v.bucket, v.path);
    if (!sourceUrl) throw new Error("Source link failed.");
    ensureConfigured();
    const res = await fal.subscribe(SFX_MODEL, { input: buildSamAudioInput(sourceUrl, sound) as never, logs: false });
    const out = parseSamAudioOutput(res.data);
    if (!out.ok) throw new Error(out.error);
    const files: Array<[string, Buffer, string]> = [];
    for (const [name, url] of [[SFX_FILES.sound, out.sound], [SFX_FILES.rest, out.rest]] as const) {
      const { buffer } = await fetchWithLimit(url, MAX_AUDIO_BYTES);
      if (!expectMedia(buffer, "audio")) throw new Error("Sound separation returned a file that is not audio.");
      files.push([name, buffer, "audio/mpeg"]);
    }
    files.push([SFX_FILES.info, Buffer.from(JSON.stringify({ sound })), "application/json"]);
    for (const [name, bytes, contentType] of files) {
      const { error } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).upload(`${folder}/${name}`, bytes, { contentType, upsert: true });
      if (error) throw new Error(`Upload failed: ${error.message}`);
    }
  } catch (error) {
    console.error("[remix/sfx] failed", { message: error instanceof Error ? error.message : String(error) });
    await refundCreditReservation(reservation.reservationId, "remix sound separation failed");
    throw new ProjectError(502, `Sound separation failed.${reservation.reservationId ? " Your credits were refunded." : ""}`);
  }

  await settleCreditReservation(reservation.reservationId);
  // Billed on output audio, which is as long as the source.
  void logFalUsage(SFX_MODEL, { user_id: userId, feature: SFX_ACTION_KEY, duration_seconds: seconds });
  return { result: await storedSfx(v.ownerId, v.key), charged: reservation.reservationId ? cost : 0, note: SFX_NOTE };
}
