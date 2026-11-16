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
  DUB_ACTION_KEY,
  DUB_CONSENT_TEXT,
  DUB_LANGUAGES,
  DUB_MODEL,
  DUB_NOTE,
  MAX_DUB_SECONDS,
  buildDubInput,
  dubCredits,
  consentRecord,
  dubFileName,
  dubFolder,
  dubFromFile,
  dubOptionsSchema,
  parseDubOutput,
  type DubLanguage,
} from "@/lib/remix/dubRules";

const MAX_SOURCE_BYTES = 200 * 1024 * 1024;

export type Dub = { language: DubLanguage; url: string };

let configured = false;
function ensureConfigured() {
  if (!configured) {
    fal.config({ credentials: process.env.FAL_AI_KEY! });
    configured = true;
  }
}

async function storedDubs(ownerId: string, key: string): Promise<Dub[]> {
  const folder = dubFolder(ownerId, key);
  const { data, error } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).list(folder);
  if (error) throw new Error(error.message);
  const names = new Set((data || []).map((f) => f.name));
  const dubs: Dub[] = [];
  for (const name of names) {
    const dub = dubFromFile(name);
    // A dub only counts with its consent record beside it.
    if (!dub || !names.has(`${dub.language}.json`)) continue;
    const url = await storageFileUrl(REMIX_OUTPUTS_BUCKET, `${folder}/${name}`);
    if (url) dubs.push({ language: dub.language, url });
  }
  return dubs.sort((a, b) => DUB_LANGUAGES.indexOf(a.language) - DUB_LANGUAGES.indexOf(b.language));
}

/** A file's length when nothing stored says it (an audio result): measured from the file itself. */
async function measuredSeconds(v: StemSource): Promise<number | null> {
  const { data: blob } = await supabaseAdmin.storage.from(v.bucket).download(v.path);
  if (!blob || blob.size > MAX_SOURCE_BYTES) return null;
  return probeDurationSeconds(Buffer.from(await blob.arrayBuffer())).catch(() => null);
}

/** Dubs already made for a result or reference, and the price for this file (per started minute). */
export async function listDubs(userId: string, target: StemTarget) {
  const source = await stemSource(userId, target, false, "audio_or_video");
  const seconds = source.seconds ?? (await measuredSeconds(source));
  return {
    dubs: await storedDubs(source.ownerId, source.key),
    credits: dubCredits(await getActionCost(DUB_ACTION_KEY), seconds ?? 60),
    note: DUB_NOTE,
    consentText: DUB_CONSENT_TEXT,
    mediaType: source.mediaType,
  };
}

const busyUsers = new Set<string>();

/**
 * Dubs an audio/video result or reference into one language, only with the
 * creator's voice consent (stored next to the dub) and the same rights a
 * remix needs. Each language is made once: asking again returns it free.
 */
export async function createDub(userId: string, target: StemTarget, raw: unknown) {
  const parsed = dubOptionsSchema.safeParse(raw ?? {});
  if (!parsed.success) throw new ProjectError(400, "Choose a language and confirm you have consent to dub this voice.");
  const { language } = parsed.data;
  if (busyUsers.has(userId)) throw new ProjectError(429, "A dub is still being made. Try again when it finishes.");
  busyUsers.add(userId);
  try {
    const v = await stemSource(userId, target, true, "audio_or_video");
    const existing = (await storedDubs(v.ownerId, v.key)).find((d) => d.language === language);
    if (existing) return { dubs: await storedDubs(v.ownerId, v.key), charged: 0, note: DUB_NOTE };

    const folder = dubFolder(v.ownerId, v.key);
    const lock = `.lock-${language}`;
    if (!(await takeStorageLock(REMIX_OUTPUTS_BUCKET, folder, lock))) {
      throw new ProjectError(409, "This language is already being dubbed. It will appear here when ready; you won't be charged twice.");
    }
    try {
      return await dubLocked(userId, v, folder, language);
    } finally {
      await releaseStorageLock(REMIX_OUTPUTS_BUCKET, folder, lock);
    }
  } finally {
    busyUsers.delete(userId);
  }
}

async function dubLocked(userId: string, v: StemSource, folder: string, language: DubLanguage) {
  const { data: blob, error: downloadError } = await supabaseAdmin.storage.from(v.bucket).download(v.path);
  if (downloadError || !blob) throw new ProjectError(410, `This ${v.noun}'s file is no longer available.`);
  if (blob.size > MAX_SOURCE_BYTES) throw new ProjectError(413, `This ${v.noun} is too large to dub.`);
  const seconds = await probeDurationSeconds(Buffer.from(await blob.arrayBuffer())).catch(() => null);
  if (!seconds) throw new ProjectError(422, "The length of this file could not be read.");
  if (seconds > MAX_DUB_SECONDS) throw new ProjectError(413, `Dubbing works on files up to ${MAX_DUB_SECONDS / 60} minutes long.`);

  // Per started minute of the file (the price listed for it is worked out the same way).
  const cost = dubCredits(await getActionCost(DUB_ACTION_KEY), seconds);
  const reservation = await reserveCredits(userId, DUB_ACTION_KEY, cost, `Remix dubbing (${language})`);
  if (!reservation.success) throw new ProjectError(402, reservation.error);

  const name = dubFileName(language, v.mediaType);
  try {
    const sourceUrl = await storageFileUrl(v.bucket, v.path);
    if (!sourceUrl) throw new Error("Source link failed.");
    ensureConfigured();
    const res = await fal.subscribe(DUB_MODEL, { input: buildDubInput(sourceUrl, v.mediaType, language) as never, logs: false });
    const out = parseDubOutput(res.data, v.mediaType);
    if (!out.ok) throw new Error(out.error);
    const { buffer } = await fetchWithLimit(out.url, MAX_SOURCE_BYTES);
    if (!expectMedia(buffer, v.mediaType)) throw new Error("Dubbing returned a file of the wrong type.");
    const { error } = await supabaseAdmin.storage
      .from(REMIX_OUTPUTS_BUCKET)
      .upload(`${folder}/${name}`, buffer, { contentType: v.mediaType === "video" ? "video/mp4" : "audio/mpeg", upsert: true });
    if (error) throw new Error(`Upload failed: ${error.message}`);
    // The consent record goes last: a dub without one is never listed.
    const { error: consentError } = await supabaseAdmin.storage
      .from(REMIX_OUTPUTS_BUCKET)
      .upload(`${folder}/${language}.json`, Buffer.from(JSON.stringify(consentRecord(userId, language, new Date()))), { contentType: "application/json", upsert: true });
    if (consentError) throw new Error(`Consent record failed: ${consentError.message}`);
  } catch (error) {
    console.error("[remix/dubbing] failed", { message: error instanceof Error ? error.message : String(error) });
    await refundCreditReservation(reservation.reservationId, "remix dubbing failed");
    await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).remove([`${folder}/${name}`]).catch(() => {});
    throw new ProjectError(502, `Dubbing failed.${reservation.reservationId ? " Your credits were refunded." : ""}`);
  }

  await settleCreditReservation(reservation.reservationId);
  // Billed per started minute: log whole minutes, as fal rounds up.
  void logFalUsage(DUB_MODEL, { user_id: userId, feature: DUB_ACTION_KEY, duration_seconds: Math.ceil(seconds / 60) * 60 });
  const dubs = await storedDubs(v.ownerId, v.key);
  // A result's dub becomes a version under it; a track's stays with the track (toolVersions.ts).
  const made = dubs.find((d) => d.language === language);
  const languageName = (() => { try { return new Intl.DisplayNames(["en"], { type: "language" }).of(language) ?? language; } catch { return language; } })();
  const version_id = made && v.noun === "result" ? await addToolVersion({ ownerId: v.ownerId, sourceVersionId: v.key, url: made.url, mediaType: v.mediaType, label: `${languageName} dub` }) : null;
  return { dubs, version_id, charged: reservation.reservationId ? cost : 0, note: DUB_NOTE };
}
