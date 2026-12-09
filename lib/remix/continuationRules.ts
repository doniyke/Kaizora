// The next clip starts from the previous clip's actual end, on every tier (Himanshu via Charles 2026-12-04:
// "only the previous shot's last frame is used as an image rather than the video, and Budget misses this
// completely… every shot starts from the previous video's actual end"). Before this, every model was given
// the last frame as one more reference picture, which the model may use or not; Budget's WAN took it as a
// look to follow, not as where to start.
//
// Each model family continues in its own way (fields read on fal.ai, 2026-12-04):
// - Premium, Seedance 2.5: reference-to-video with task "extension" carries on from the clip itself
//   (video_urls), with the elements still as pictures.
// - Budget, WAN 2.7: image-to-video with video_url, "a video clip to continue from".
// - Standard, Kling v4: reference-to-video with start_image_url (the last frame as the first frame),
//   with the elements still as pictures.
// - The backups (Seedance 2.0, Wan 3.0, MiniMax H3): their image-to-video, the last frame as the first frame.
// Pure.

import type { VideoModel } from "@/lib/remix/modelCatalog";

/** How a clip carries on: from the clip itself, or from its last frame as the new clip's first frame. */
export type ContinueMode = "clip" | "start_frame";

export interface ContinuationSources {
  /** The previous clip's last frame (a picture the provider can fetch). */
  frameUrl: string;
  /** The previous clip's last few seconds (a short video the provider can fetch), when it is long enough. */
  tailUrl: string | null;
  tailSeconds: number | null;
}

/**
 * How much of the previous clip is sent to continue from: its last 3 seconds. Enough for the motion to
 * carry on; short, because models that bill the clip they're given bill those seconds too.
 */
export const CONTINUE_TAIL_SECONDS = 3;
/** WAN 2.7 and Seedance take a clip of at least about 2 seconds. */
export const CONTINUE_TAIL_MIN_SECONDS = 2;

/** The part of the previous clip sent to continue from; null when it's too short (the last frame is used). */
export function tailWindow(clipSeconds: number | null): { start: number; seconds: number } | null {
  if (!clipSeconds || !Number.isFinite(clipSeconds) || clipSeconds < CONTINUE_TAIL_MIN_SECONDS) return null;
  const seconds = Math.min(CONTINUE_TAIL_SECONDS, clipSeconds);
  return { start: Math.round((clipSeconds - seconds) * 1000) / 1000, seconds };
}

export const WAN27_CONTINUE_ENDPOINT = "fal-ai/wan/v2.7/image-to-video";
export const KLING4_REFERENCE_ENDPOINT = "kling/v4/reference-to-video";
export const SEEDANCE25_REFERENCE_ENDPOINT = "bytedance/seedance-2.5/reference-to-video";
export const WAN3_START_FRAME_ENDPOINT = "alibaba/wan-3.0/image-to-video";
export const MINIMAX_START_FRAME_ENDPOINT = "minimax/h3-max/image-to-video";
export const SEEDANCE2_START_FRAME_ENDPOINT = "bytedance/seedance-2.0/image-to-video";
export const SEEDANCE25_START_FRAME_ENDPOINT = "bytedance/seedance-2.5/image-to-video";

/** What the model is told when it carries on from the clip itself. */
export const CLIP_CONTINUE_NOTE =
  "Continue the given video from its very last frame: the new clip starts exactly where it ends, with the same person, face, clothes, products, place, light and colour grade, and the motion carries on without a cut.";
/** What the model is told when the last frame is its first frame. */
export const FRAME_CONTINUE_NOTE =
  "The first frame is the last frame of the previous clip: start exactly on it and carry on from that moment, with the same person, face, clothes, products, place, light and colour grade, and no cut.";

export interface ContinuationShot {
  /** The prompt with the elements' @Image labels, for models that also take the elements as pictures. */
  promptWithElements: string;
  /** The same prompt without picture labels, for models given only the frame or the clip. */
  plainPrompt: string;
  /** The elements' pictures (people, products, places), best first. */
  imageUrls: string[];
  /** A voice or song, when there is one. */
  audioUrls: string[];
  seconds: number;
}

export interface ContinuationCall {
  endpoint: string;
  input: Record<string, unknown>;
  mode: ContinueMode;
  /** Seconds of the previous clip sent (some models bill them). */
  inputSeconds: number;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, Math.round(value)));
const withNote = (note: string, prompt: string, max: number) => `${note}\n\n${prompt}`.trim().slice(0, max);
/** A prompt for a model that sees no reference pictures: their labels read as plain words. */
export function withoutPictureLabels(prompt: string): string {
  return prompt.replace(/@Image\d+/g, "the subject shown").replace(/@Video\d+/g, "the previous clip").replace(/@Audio\d+/g, "the sound");
}

/**
 * The fal request that continues a clip on this model: which endpoint, in its own field names. The
 * model is the one the tier's route picked (modelCatalog.ts); a continuation keeps its price class.
 */
export function continuationCall(
  model: Pick<VideoModel, "id" | "input">,
  shot: ContinuationShot,
  output: { resolution: string; aspectRatio: string; audio: boolean },
  seed: number | undefined,
  sources: ContinuationSources,
): ContinuationCall {
  const seeded = seed === undefined ? {} : { seed };
  const plainFrame = withNote(FRAME_CONTINUE_NOTE, withoutPictureLabels(shot.plainPrompt), 5000);
  const tail = sources.tailUrl && sources.tailSeconds ? { url: sources.tailUrl, seconds: sources.tailSeconds } : null;

  if (model.input === "wan27") {
    // Budget: WAN 2.7 carries on from the clip itself; from the last frame when the clip is too short.
    return {
      endpoint: WAN27_CONTINUE_ENDPOINT,
      mode: tail ? "clip" : "start_frame",
      inputSeconds: tail?.seconds ?? 0,
      input: {
        prompt: tail ? withNote(CLIP_CONTINUE_NOTE, withoutPictureLabels(shot.plainPrompt), 5000) : plainFrame,
        ...(tail ? { video_url: tail.url } : { image_url: sources.frameUrl }),
        ...(shot.audioUrls[0] ? { audio_url: shot.audioUrls[0] } : {}),
        resolution: output.resolution === "1080p" ? "1080p" : "720p",
        duration: clamp(shot.seconds, 2, 15),
        ...seeded,
      },
    };
  }
  if (model.input === "wan") {
    return {
      endpoint: WAN3_START_FRAME_ENDPOINT,
      mode: "start_frame",
      inputSeconds: 0,
      input: {
        prompt: plainFrame,
        start_image_url: sources.frameUrl,
        resolution: output.resolution,
        aspect_ratio: "adaptive",
        duration: clamp(shot.seconds, 2, 30),
        audio: output.audio,
        ...seeded,
      },
    };
  }
  if (model.input === "minimax") {
    return {
      endpoint: MINIMAX_START_FRAME_ENDPOINT,
      mode: "start_frame",
      inputSeconds: 0,
      input: {
        prompt: plainFrame,
        image_url: sources.frameUrl,
        ...(shot.audioUrls[0] ? { target_audio_url: shot.audioUrls[0] } : {}),
        duration: Math.max(2, Math.min(15, shot.seconds)),
        // As its regular call: the route offers it at 480p (Budget) or 1080p.
        resolution: output.resolution.toUpperCase(),
        prompt_expansion_mode: "balanced",
        ...seeded,
      },
    };
  }
  if (model.input === "kling") {
    // Standard: Kling v4 reference-to-video takes the last frame as its first frame AND the elements as pictures.
    // The first frame counts toward its 10 pictures.
    return {
      endpoint: KLING4_REFERENCE_ENDPOINT,
      mode: "start_frame",
      inputSeconds: 0,
      input: {
        prompt: withNote(FRAME_CONTINUE_NOTE, shot.promptWithElements.replace(/@Audio\d+/g, "the music"), 2500),
        start_image_url: sources.frameUrl,
        ...(shot.imageUrls.length ? { image_urls: shot.imageUrls.slice(0, 9) } : {}),
        duration: clamp(shot.seconds, 3, 30),
        aspect_ratio: "auto",
        resolution: output.resolution === "1080p" ? "1080p" : "720p",
        generate_audio: output.audio,
      },
    };
  }
  if (model.id === "seedance-2-5-reference-to-video") {
    // Premium: Seedance 2.5 extends the clip itself, the elements still as pictures.
    if (tail) {
      return {
        endpoint: SEEDANCE25_REFERENCE_ENDPOINT,
        mode: "clip",
        inputSeconds: tail.seconds,
        input: {
          prompt: withNote(CLIP_CONTINUE_NOTE.replace("the given video", "@Video1"), shot.promptWithElements, 5000),
          task: "extension",
          video_urls: [tail.url],
          ...(shot.imageUrls.length ? { image_urls: shot.imageUrls.slice(0, 30) } : {}),
          ...(shot.audioUrls.length ? { audio_urls: shot.audioUrls.slice(0, 10) } : {}),
          resolution: output.resolution,
          duration: String(clamp(shot.seconds, 4, 30)),
          aspect_ratio: "auto",
          generate_audio: output.audio,
          ...seeded,
        },
      };
    }
    return {
      endpoint: SEEDANCE25_START_FRAME_ENDPOINT,
      mode: "start_frame",
      inputSeconds: 0,
      input: {
        prompt: plainFrame,
        image_url: sources.frameUrl,
        resolution: output.resolution,
        duration: String(clamp(shot.seconds, 4, 30)),
        generate_audio: output.audio,
      },
    };
  }
  // Seedance 2.0 (Standard's and Premium's backup): its image-to-video, the last frame first. No seed input.
  return {
    endpoint: SEEDANCE2_START_FRAME_ENDPOINT,
    mode: "start_frame",
    inputSeconds: 0,
    input: {
      prompt: plainFrame,
      image_url: sources.frameUrl,
      resolution: output.resolution,
      duration: String(clamp(shot.seconds, 4, 15)),
      aspect_ratio: "auto",
      generate_audio: output.audio,
    },
  };
}

/**
 * Some models answer an extension with the old clip and the new part together. The new clip is what
 * comes after the part sent: cut it off when the answer is clearly that much longer than asked.
 */
export function newPartStart(outputSeconds: number | null, askedSeconds: number, sentSeconds: number): number {
  if (!outputSeconds || sentSeconds <= 0) return 0;
  return outputSeconds >= askedSeconds + sentSeconds - 1 && outputSeconds > askedSeconds + 1 ? sentSeconds : 0;
}

/** Shown on the version when the clip couldn't be continued from its end and the last frame led the pictures instead. */
export const CONTINUE_FROM_END_UNAVAILABLE =
  "Continuing straight from the previous clip's end wasn't available just now, so its last frame led the pictures instead.";
