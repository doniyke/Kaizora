// Shrinks a video reference in the browser before it uploads, so big phone
// clips upload fast. Same resolution, frame rate, length and sound: only the
// bitrate drops, to a "very high" quality level that looks the same. Uses the
// browser's own video encoder (via mediabunny, loaded only when needed). The
// original is used whenever shrinking isn't supported, fails, or saves little.

/** Files below this upload quickly already. */
export const COMPRESS_MIN_BYTES = 8 * 1024 * 1024;
/** Keep the re-saved file only if it is at least this much smaller. */
export const COMPRESS_MIN_SAVING = 0.2;

export function worthCompressing(bytes: number, type: string): boolean {
  return type.startsWith("video/") && bytes >= COMPRESS_MIN_BYTES;
}

export function keepCompressed(originalBytes: number, compressedBytes: number): boolean {
  return compressedBytes > 0 && compressedBytes <= originalBytes * (1 - COMPRESS_MIN_SAVING);
}

/**
 * The file to upload: a smaller copy when that works and saves enough,
 * otherwise the original. Never throws.
 */
export async function compressVideo(file: File, onProgress?: (fraction: number) => void): Promise<File> {
  if (!worthCompressing(file.size, file.type) || typeof window === "undefined" || !("VideoEncoder" in window)) return file;
  try {
    const { Input, Output, Conversion, ALL_FORMATS, BlobSource, Mp4OutputFormat, BufferTarget, Quality } = await import("mediabunny");
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    const target = new BufferTarget();
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target });
    const conversion = await Conversion.init({
      input,
      output,
      // Size, frame rate and rotation stay as recorded; only the bitrate changes.
      video: { codec: "avc", quality: new Quality("very-high"), forceTranscode: true, hardwareAcceleration: "prefer-hardware" },
      // Sound is copied as it is when the container allows it.
      audio: { codec: "aac", quality: new Quality("very-high") },
    });
    // Losing a track (e.g. the sound) is never acceptable: upload the original instead.
    if (!conversion.isValid || conversion.discardedTracks.length > 0) return file;
    if (onProgress) conversion.onProgress = (p) => onProgress(Math.min(1, Math.max(0, p)));
    await conversion.execute();
    const buffer = target.buffer;
    if (!buffer || !keepCompressed(file.size, buffer.byteLength)) return file;
    return new File([buffer], file.name.replace(/\.[^.]+$/, "") + ".mp4", { type: "video/mp4", lastModified: file.lastModified });
  } catch {
    return file;
  }
}
