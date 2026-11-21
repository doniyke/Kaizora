// Lip sync (Charles 2026-11-18: "There is a audio-video synchronization issue with this clip fix it",
// "The agent is not catching audio-video synchronization", "It made a new video with the audio still
// bad"). Making the video again can't fix it: a new take has its own timing. Instead the mouths in the
// video are redrawn to the words already in its own sound by Sync Lipsync 2.0 Pro on fal, and the
// rest of the picture and the sound stay the video's own.
//
// Verified on fal.ai 2026-11-18 (fal-ai/sync-lipsync/v2/pro): input video_url + audio_url (+ sync_mode,
// default cut_off), output { video: { url } }, "$5 per minute". No published length limit; we take up
// to a minute so a run ends well inside the route's time limit. Pure (no server imports).

export const LIP_SYNC_ACTION_KEY = "remix_project_lipsync";
export const LIP_SYNC_MODEL = "fal-ai/sync-lipsync/v2/pro";
/** fal's price: $5 a minute of video. */
export const LIP_SYNC_USD_PER_SECOND = 5 / 60;
export const MAX_LIP_SYNC_SECONDS = 60;
export const LIP_SYNC_FILE = "lipsync.mp4";
export const LIP_SYNC_LABEL = "Lip sync fixed";

export const LIP_SYNC_NOTE =
  "Lip sync redraws the mouths so they move with the words already in the video's sound. The rest of the picture and the sound stay as they are. Check faces and teeth before using it.";

/** Whole seconds, rounded up (a 14.7 s video is 15 s): the price is a whole number of credits a second. */
export function lipSyncSeconds(seconds: number): number {
  return Math.max(1, Math.ceil(seconds - 1e-6));
}

/** What a lip sync of this video costs: the per-second price times its whole seconds. */
export function lipSyncCredits(perSecond: number, seconds: number): number {
  return Math.max(0, Math.round(perSecond)) * lipSyncSeconds(seconds);
}

/** What fal charges for it, in USD. */
export function lipSyncCostUsd(seconds: number): number {
  return Math.round(seconds * LIP_SYNC_USD_PER_SECOND * 10000) / 10000;
}

/** The fixed copy lives apart from the source: `<owner>/lipsync/<versionId | ref-<id>>/lipsync.mp4`. */
export function lipSyncFolder(ownerId: string, key: string): string {
  return `${ownerId}/lipsync/${key}`;
}

export function lipSyncPath(ownerId: string, key: string): string {
  return `${lipSyncFolder(ownerId, key)}/${LIP_SYNC_FILE}`;
}

/** Request body for fal-ai/sync-lipsync/v2/pro: the video and its own sound, cut to the shorter of the two. */
export function buildLipSyncInput(videoUrl: string, audioUrl: string) {
  return { video_url: videoUrl, audio_url: audioUrl, sync_mode: "cut_off" as const };
}

/** The fixed video's URL; anything but an https URL counts as a failed run (refunded). */
export function parseLipSyncOutput(data: unknown): { ok: true; url: string } | { ok: false; error: string } {
  const video = data && typeof data === "object" ? (data as { video?: { url?: unknown } }).video : undefined;
  const url = typeof video?.url === "string" ? video.url : "";
  return /^https:\/\//.test(url) ? { ok: true, url } : { ok: false, error: "Lip sync returned no video." };
}

// ── A run that outlives its request (Charles 2026-11-21: "It sent over the request but failed to fetch.
// As you can see we were charged in Fal for this version") ──
// fal took 126 s on a 15 s clip, past the agent's own time limit: the request was cut off, fal finished
// and charged, and the fixed video was never saved. Now the run is handed to fal's queue and its id is
// written down first: whoever asks next (the agent, the button) picks the same run up — its video is
// saved then, and nothing is charged twice.

export const LIP_SYNC_RUN_FILE = ".run.json";
/**
 * How long one request waits on fal before answering "running". The app runs on Railway, where a request
 * held open about two minutes was dropped ("Failed to fetch") whatever the route's own limit: the server
 * answers well before that and finishes the run itself (lipSync.ts), and the canvas looks for the video.
 */
export const LIP_SYNC_WAIT_MS = 45_000;
/** The server keeps waiting on fal for this long after answering (a minute of video takes about 8). */
export const LIP_SYNC_BACKGROUND_MS = 15 * 60 * 1000;
/** How often fal is asked whether it has finished. */
export const LIP_SYNC_POLL_MS = 4_000;
/** A run older than this is treated as lost: its credits are returned and a new one can start. */
export const LIP_SYNC_RUN_MAX_AGE_MS = 6 * 60 * 60 * 1000;

export const LIP_SYNC_STILL_RUNNING =
  "Running: the lip sync takes about 8 seconds for each second of video. It appears on the canvas as a new version when it's done, and nothing more is charged.";

/** The run written down before waiting on fal: its fal request, the credits held for it, its price. */
export type LipSyncRun = { requestId: string; reservationId: string | null; credits: number; seconds: number; startedAt: number };

export function parseLipSyncRun(raw: unknown): LipSyncRun | null {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.requestId !== "string" || !/^[A-Za-z0-9-]{8,80}$/.test(v.requestId)) return null;
  if (typeof v.startedAt !== "number" || !Number.isFinite(v.startedAt)) return null;
  return {
    requestId: v.requestId,
    reservationId: typeof v.reservationId === "string" ? v.reservationId : null,
    credits: typeof v.credits === "number" && v.credits >= 0 ? Math.round(v.credits) : 0,
    seconds: typeof v.seconds === "number" && v.seconds > 0 ? v.seconds : 0,
    startedAt: v.startedAt,
  };
}

/** True when a written-down run is too old to still be waited for. */
export function lipSyncRunLost(run: LipSyncRun, now: number): boolean {
  return now - run.startedAt > LIP_SYNC_RUN_MAX_AGE_MS;
}
