// Identifies media by its first bytes, not by the name or a reported type,
// so a mislabelled or corrupt file is caught before it is stored or analysed.
// Pure.

export type SniffedMedia = { kind: "image" | "video" | "audio"; mime: string };

const ascii = (b: Uint8Array, start: number, text: string) =>
  b.length >= start + text.length && [...text].every((c, i) => b[start + i] === c.charCodeAt(0));

export function sniffMedia(bytes: Uint8Array): SniffedMedia | null {
  const b = bytes;
  if (b.length < 12) return null;

  // Images
  if (b[0] === 0x89 && ascii(b, 1, "PNG")) return { kind: "image", mime: "image/png" };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { kind: "image", mime: "image/jpeg" };
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP")) return { kind: "image", mime: "image/webp" };
  if (ascii(b, 0, "GIF8")) return { kind: "image", mime: "image/gif" };

  // ISO base media (MP4 / MOV / M4A): "ftyp" box at byte 4; the brand tells audio from video.
  if (ascii(b, 4, "ftyp")) {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
    if (brand === "M4A " || brand === "M4B ") return { kind: "audio", mime: "audio/mp4" };
    if (brand === "qt  ") return { kind: "video", mime: "video/quicktime" };
    return { kind: "video", mime: "video/mp4" };
  }
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { kind: "video", mime: "video/webm" };

  // Audio
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "WAVE")) return { kind: "audio", mime: "audio/wav" };
  if (ascii(b, 0, "ID3")) return { kind: "audio", mime: "audio/mpeg" };
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) !== 0) return { kind: "audio", mime: "audio/mpeg" };
  if (ascii(b, 0, "fLaC")) return { kind: "audio", mime: "audio/flac" };
  if (ascii(b, 0, "OggS")) return { kind: "audio", mime: "audio/ogg" };

  return null;
}

/** The sniffed type when it is the expected kind; null otherwise. */
export function expectMedia(bytes: Uint8Array, kind: SniffedMedia["kind"]): SniffedMedia | null {
  const found = sniffMedia(bytes);
  return found && found.kind === kind ? found : null;
}
