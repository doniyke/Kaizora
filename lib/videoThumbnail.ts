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

export const VIDEO_THUMBNAIL_EXTENSION = "jpg";
export const VIDEO_THUMBNAIL_MIME = THUMBNAIL_MIME;

function captureFrame(src: string, crossOrigin: boolean) {
  return new Promise<Blob | null>((resolve) => {
    const video = document.createElement("video");
    video.preload = "auto";
    video.muted = true;
    video.playsInline = true;
    if (crossOrigin) video.crossOrigin = "anonymous";

    const cleanup = () => {
      video.pause();
      video.removeAttribute("src");
      video.load();
    };

    const fail = () => {
      cleanup();
      resolve(null);
    };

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

      context.drawImage(video, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          cleanup();
          resolve(blob);
        },
        THUMBNAIL_MIME,
        THUMBNAIL_QUALITY,
      );
    };

    // Nudge past the first frame once there's enough data to seek, then grab
    // whatever we land on. If the seek never resolves we still capture on
    // loadeddata rather than hanging.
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
