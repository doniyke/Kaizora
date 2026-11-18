// Kling for people (pure rules). Seedance refuses photos of realistic people
// ("likenesses of real people", even AI-made ones), so:
//   - a photo of a person plus a consented voice recording (no video) becomes a
//     talking video with lip-sync (Kling AI Avatar v2 Pro);
//   - any other video Seedance refuses for a likeness is made by Kling 4.0
//     reference-to-video from the same references; a song is laid over after.
// Endpoints and prices verified on fal.ai 2026-11-05.

export const KLING_REFERENCE_ENDPOINT = "kling/v4/reference-to-video";
export const KLING_AVATAR_ENDPOINT = "fal-ai/kling-video/ai-avatar/v2/pro";

/** fal prices per second of output (reference-to-video: video refs bill input + output, min 2× output). */
export const KLING_REFERENCE_USD_PER_SECOND = { "720p": 0.157, "1080p": 0.235 } as const;
export const KLING_REFERENCE_WITH_VIDEO_USD_PER_SECOND = { "720p": 0.094, "1080p": 0.141 } as const;
export const KLING_AVATAR_USD_PER_SECOND = 0.115;

/** Kling's limits. */
export const KLING_MIN_SECONDS = 3;
export const KLING_MAX_SECONDS = 30;
export const KLING_MAX_IMAGES = 10;
export const KLING_MAX_VIDEOS = 5;
const KLING_ASPECTS = new Set(["16:9", "9:16", "1:1", "21:9"]);

/** A refusal of a person's likeness (Seedance's wording). */
export const LIKENESS_REFUSAL = /likeness|real people|private information/i;
/** Recorded on a video Kling made because Seedance refused the face; it is billed at the Standard price. */
export const KLING_LIKENESS_FALLBACK = "seedance (likeness refused)";

type Ref = { role: string; media: string; position: number; url: string };

/** A talking avatar: a person's photo and a voice recording, and no video. Null otherwise. */
export function talkingAvatarSource<R extends Ref>(refs: readonly R[]): { image: R; voice: R } | null {
  const sorted = [...refs].sort((a, b) => a.position - b.position);
  if (sorted.some((r) => r.media === "video")) return null;
  const voice = sorted.find((r) => r.media === "audio" && r.role === "voice");
  const image = sorted.find((r) => r.media === "image" && r.role === "character");
  return voice && image ? { image, voice } : null;
}

/** The avatar request: the photo speaks the recording; the prompt sets expression and movement. */
export function buildAvatarInput(imageUrl: string, audioUrl: string, instruction: string) {
  const prompt = `${instruction.trim().slice(0, 400) || "Speaks naturally to the camera"}. Natural expression and small head movements; keep the face, hair and clothing exactly as in the photo. Do not add any text, letters or logos.`;
  return { image_url: imageUrl, audio_url: audioUrl, prompt };
}

/**
 * The reference-to-video request from the same prompt Seedance was given:
 * pictures and clips keep their @Image/@Video numbers; a song is not sent
 * (Kling has no audio input), so @Audio mentions become "the music".
 */
export function buildKlingReferenceInput(input: {
  prompt: string;
  imageUrls: string[];
  videoUrls: string[];
  duration: number;
  aspectRatio: string;
  resolution: string;
}) {
  return {
    prompt: input.prompt.replace(/@Audio\d+/g, "the music").slice(0, 2500),
    ...(input.imageUrls.length ? { image_urls: input.imageUrls.slice(0, KLING_MAX_IMAGES) } : {}),
    ...(input.videoUrls.length ? { video_urls: input.videoUrls.slice(0, KLING_MAX_VIDEOS) } : {}),
    duration: Math.max(KLING_MIN_SECONDS, Math.min(KLING_MAX_SECONDS, Math.round(input.duration))),
    aspect_ratio: KLING_ASPECTS.has(input.aspectRatio) ? input.aspectRatio : "auto",
    resolution: input.resolution === "1080p" ? "1080p" : "720p",
  };
}

/** Provider cost estimate for one reference-to-video run. */
export function klingReferenceCostUsd(seconds: number, resolution: string, videoSeconds: number): number {
  const res = resolution === "1080p" ? "1080p" : "720p";
  const usd = videoSeconds > 0
    ? Math.max(2 * seconds, seconds + videoSeconds) * KLING_REFERENCE_WITH_VIDEO_USD_PER_SECOND[res]
    : seconds * KLING_REFERENCE_USD_PER_SECOND[res];
  return Math.round(usd * 10000) / 10000;
}
