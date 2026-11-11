// Mime type and file extension for stored remix media. Pure.

export type RemixMedia = "image" | "video" | "audio";

const DEFAULT_MIME: Record<RemixMedia, string> = {
  image: "image/png",
  video: "video/mp4",
  audio: "audio/mpeg",
};

const EXT_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/flac": "flac",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
};

/**
 * The content type and extension to store a file under: the reported mime
 * when it matches the expected kind, otherwise the kind's default.
 */
export function storedMediaType(kind: RemixMedia, mime?: string | null): { mime: string; ext: string } {
  const m = (mime || "").toLowerCase();
  const chosen = m.startsWith(`${kind}/`) && EXT_BY_MIME[m] ? m : DEFAULT_MIME[kind];
  return { mime: chosen, ext: EXT_BY_MIME[chosen] };
}
