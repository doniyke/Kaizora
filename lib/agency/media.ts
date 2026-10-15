// Pure helpers for the agency library: what kind of file this is, where it
// came from, and which archive entries are worth importing.
//
// No imports from "@/…" here — the node:test suite loads this file directly.

export type LibraryModality =
  | "image"
  | "video"
  | "audio"
  | "text"
  | "document"
  | "other";

const EXTENSION_MODALITY: Record<string, LibraryModality> = {
  jpg: "image",
  jpeg: "image",
  png: "image",
  webp: "image",
  gif: "image",
  avif: "image",
  heic: "image",
  heif: "image",
  tif: "image",
  tiff: "image",
  bmp: "image",
  svg: "image",

  mp4: "video",
  m4v: "video",
  mov: "video",
  webm: "video",
  mkv: "video",
  avi: "video",
  wmv: "video",
  mpg: "video",
  mpeg: "video",
  mxf: "video",
  "3gp": "video",

  mp3: "audio",
  wav: "audio",
  aac: "audio",
  m4a: "audio",
  flac: "audio",
  ogg: "audio",
  oga: "audio",
  opus: "audio",
  aif: "audio",
  aiff: "audio",
  wma: "audio",

  txt: "text",
  md: "text",
  markdown: "text",
  csv: "text",
  json: "text",
  srt: "text",
  vtt: "text",
  rtf: "text",
  html: "text",
  htm: "text",

  pdf: "document",
  doc: "document",
  docx: "document",
  ppt: "document",
  pptx: "document",
  xls: "document",
  xlsx: "document",
  key: "document",
  pages: "document",
};

const EXTENSION_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  heic: "image/heic",
  heif: "image/heif",
  tif: "image/tiff",
  tiff: "image/tiff",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mkv: "video/x-matroska",
  avi: "video/x-msvideo",
  wmv: "video/x-ms-wmv",
  mpg: "video/mpeg",
  mpeg: "video/mpeg",
  mxf: "application/mxf",
  "3gp": "video/3gpp",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  aac: "audio/aac",
  m4a: "audio/mp4",
  flac: "audio/flac",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/opus",
  aif: "audio/aiff",
  aiff: "audio/aiff",
  wma: "audio/x-ms-wma",
  txt: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  srt: "application/x-subrip",
  vtt: "text/vtt",
  rtf: "application/rtf",
  html: "text/html",
  htm: "text/html",
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  zip: "application/zip",
};

/** Lower-case extension without the dot; "" when there is none. */
export function extensionOf(fileName: string): string {
  const base = baseNameOf(fileName);
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

/** The last path segment, whichever slash the archive used. */
export function baseNameOf(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? "";
}

/**
 * A MIME type from a zip entry or a remote listing is often missing or
 * generic ("application/octet-stream"), so a specific one wins and the
 * extension decides otherwise.
 */
export function modalityFor(
  fileName: string,
  mimeType?: string | null,
): LibraryModality {
  const mime = (mimeType ?? "").toLowerCase();
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("text/")) return "text";
  if (mime === "application/pdf") return "document";

  return EXTENSION_MODALITY[extensionOf(fileName)] ?? "other";
}

export function mimeTypeFor(fileName: string, mimeType?: string | null): string {
  const mime = (mimeType ?? "").toLowerCase();
  if (mime && mime !== "application/octet-stream" && mime !== "binary/octet-stream") {
    return mime;
  }
  return EXTENSION_MIME[extensionOf(fileName)] ?? "application/octet-stream";
}

export function isArchive(fileName: string, mimeType?: string | null): boolean {
  const mime = (mimeType ?? "").toLowerCase();
  return (
    extensionOf(fileName) === "zip" ||
    mime === "application/zip" ||
    mime === "application/x-zip-compressed"
  );
}

const SKIPPED_NAMES = new Set(["thumbs.db", "desktop.ini", ".ds_store", "icon\r"]);

/**
 * Archive and folder junk that would otherwise land in the library as
 * "assets": macOS resource forks, Finder/Explorer metadata, hidden files,
 * and directory entries themselves.
 */
export function shouldSkipEntry(path: string): boolean {
  if (!path || path.endsWith("/") || path.endsWith("\\")) return true;

  const segments = path.split(/[\\/]/).filter(Boolean);
  if (segments.length === 0) return true;
  if (segments.some((segment) => segment === "__MACOSX")) return true;

  const name = segments[segments.length - 1];
  if (SKIPPED_NAMES.has(name.toLowerCase())) return true;
  // Hidden files, including AppleDouble "._photo.jpg" companions.
  if (name.startsWith(".")) return true;

  return false;
}

/** The folder part of an entry path: "Client A/Summer/hero.jpg" → "Client A/Summer". */
export function folderPathOf(path: string): string {
  const segments = path.split(/[\\/]/).filter(Boolean);
  return segments.slice(0, -1).join("/");
}

/** Join a prefix (an archive name, a Drive folder) onto an entry's folder path. */
export function joinFolderPath(...parts: Array<string | null | undefined>): string {
  return parts
    .flatMap((part) => (part ?? "").split(/[\\/]/))
    .map((segment) => segment.trim())
    .filter(Boolean)
    .join("/");
}

const MAX_FOLDER_TAG_LENGTH = 60;

/**
 * Folders become metadata: every folder segment is a tag, normalized so
 * "Summer  Campaign" and "summer campaign" filter together.
 */
export function folderTagsFor(folderPath: string): string[] {
  const tags = folderPath
    .split(/[\\/]/)
    .map((segment) =>
      segment
        .replace(/\.zip$/i, "")
        .replace(/[_]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase(),
    )
    .filter((segment) => segment.length > 0 && segment.length <= MAX_FOLDER_TAG_LENGTH);

  return Array.from(new Set(tags));
}

/** "summer_hero-v2.final.jpg" → "Summer hero v2 final" — a title until the classifier gives a better one. */
export function titleFromFileName(fileName: string): string {
  const base = baseNameOf(fileName);
  const dot = base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const words = stem
    .replace(/[_\-.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!words) return "Untitled";
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const MAX_OBJECT_NAME_LENGTH = 120;

/**
 * Supabase Storage keys accept a restricted ASCII set. Accents are folded,
 * anything else outside the set becomes "_", and the extension is kept so the
 * object still opens as the right type.
 */
export function safeObjectName(fileName: string): string {
  const base = baseNameOf(fileName) || "file";
  const folded = base.normalize("NFKD").replace(/[̀-ͯ]/g, "");
  const cleaned = folded
    .replace(/[^A-Za-z0-9!\-_.*'()&$@=;:+,? ]/g, "_")
    .replace(/\s+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[._]+/, "");

  const name = cleaned || "file";
  if (name.length <= MAX_OBJECT_NAME_LENGTH) return name;

  const ext = extensionOf(name);
  const keep = MAX_OBJECT_NAME_LENGTH - (ext ? ext.length + 1 : 0);
  return ext ? `${name.slice(0, keep)}.${ext}` : name.slice(0, keep);
}

/** Where an imported file lives in the bucket. The first segment must be the owner (storage policy). */
export function libraryObjectPath(
  ownerId: string,
  importId: string,
  uniqueId: string,
  fileName: string,
): string {
  return `${ownerId}/${importId}/${uniqueId}-${safeObjectName(fileName)}`;
}

/** Human-readable size for the UI. */
export function formatBytes(bytes: number | null | undefined): string {
  const value = Number(bytes ?? 0);
  if (!Number.isFinite(value) || value <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const exponent = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  const scaled = value / 1024 ** exponent;
  return `${scaled >= 10 || exponent === 0 ? Math.round(scaled) : scaled.toFixed(1)} ${units[exponent]}`;
}
