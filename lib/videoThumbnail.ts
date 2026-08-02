/**
 * Capture a still frame from a video, in the browser, as a JPEG blob.
 *
 * Lifted out of the creator upload pages so every upload path can produce a
 * poster image. Canvas capture needs a decoded frame, so this only works
 * client-side — callers must be in a "use client" component.
 */

const THUMBNAIL_MIME = "image/jpeg";
const THUMBNAIL_QUALITY = 0.92;

/** Seek a touch past zero — frame 0 is often black on encoded video. */
const CAPTURE_SEEK_SECONDS = 0.1;

/**
 * A codec the browser can't decode may fire neither `loadeddata` nor `error`,
 * and callers await this inline in their upload flow. Give up rather than
 * leaving the upload hanging on a poster we were always willing to skip.
 */
const CAPTURE_TIMEOUT_MS = 15_000;

export const VIDEO_THUMBNAIL_EXTENSION = "jpg";
export const VIDEO_THUMBNAIL_MIME = THUMBNAIL_MIME;

function captureFrame(src: string, crossOrigin: boolean) {
  return new Promise<Blob | null>((resolve) => {
    const video = document.createElement("video");
    video.preload = "auto";
    video.muted = true;
    video.playsInline = true;
    if (crossOrigin) video.crossOrigin = "anonymous";

    let settled = false;
    let timer = 0;

    const finish = (blob: Blob | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.pause();
      video.removeAttribute("src");
      video.load();
      resolve(blob);
    };

    const fail = () => finish(null);

    timer = window.setTimeout(fail, CAPTURE_TIMEOUT_MS);

    const capture = () => {
      const width = video.videoWidth;
      const height = video.videoHeight;

      if (!width || !height) {
        fail();
        return;
      }

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");

      if (!context) {
        fail();
        return;
      }

      try {
        context.drawImage(video, 0, 0, width, height);
        // Throws on a cross-origin canvas that the bucket didn't allow.
        canvas.toBlob((blob) => finish(blob), THUMBNAIL_MIME, THUMBNAIL_QUALITY);
      } catch {
        fail();
      }
    };

    // Nudge past the first frame once there's enough data to seek, then grab
    // whatever we land on. Videos too short to seek are captured as-is.
    video.addEventListener(
      "loadeddata",
      () => {
        if (video.duration && video.duration > CAPTURE_SEEK_SECONDS) {
          video.addEventListener("seeked", capture, { once: true });
          video.currentTime = CAPTURE_SEEK_SECONDS;
          return;
        }
        capture();
      },
      { once: true },
    );
    video.addEventListener("error", fail, { once: true });

    video.src = src;
  });
}

/** Capture from a local File/Blob that hasn't been uploaded yet. */
export async function createVideoThumbnailFromFile(file: Blob) {
  const objectUrl = URL.createObjectURL(file);
  try {
    return await captureFrame(objectUrl, false);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Capture from an already-hosted video. The bucket must send permissive CORS
 * headers or the canvas is tainted and `toBlob` throws — in that case this
 * resolves null and the caller keeps its existing fallback.
 */
export async function createVideoThumbnailFromUrl(videoUrl: string) {
  try {
    return await captureFrame(videoUrl, true);
  } catch {
    return null;
  }
}
