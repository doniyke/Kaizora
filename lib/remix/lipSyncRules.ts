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
