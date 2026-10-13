// What the Google Picker hands back when a client chooses Drive files to
// import, cleaned up before it is stored on the import.
//
// Drive is connected with the drive.file scope: KAIZORA can read exactly the
// files the client picks in Google's Picker and nothing else. That scope is
// "non-sensitive", so the app needs only Google's basic verification — no
// restricted-scope review or security assessment. The trade-off is that the
// client picks files (many at once), not a whole folder by link.
//
// Pure — the node:test suite loads this file directly.

export interface PickedDriveFile {
  id: string;
  name: string;
  mimeType: string | null;
  sizeBytes: number | null;
}

/** One import can carry this many picked files; pick again for more. */
export const MAX_PICKED_FILES = 5000;

const DRIVE_FILE_ID = /^[A-Za-z0-9_-]{10,200}$/;
const FOLDER_MIME = "application/vnd.google-apps.folder";

/**
 * Keep well-formed, distinct file ids; drop folders (drive.file doesn't
 * reach inside them) and anything over the limit.
 */
export function normalizePickedFiles(raw: unknown): PickedDriveFile[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const files: PickedDriveFile[] = [];

  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id.trim() : "";
    if (!DRIVE_FILE_ID.test(id) || seen.has(id)) continue;

    const mimeType = typeof record.mimeType === "string" && record.mimeType ? record.mimeType : null;
    if (mimeType === FOLDER_MIME) continue;

    const name = typeof record.name === "string" && record.name.trim() ? record.name.trim().slice(0, 300) : id;
    const size = Number(record.sizeBytes);

    seen.add(id);
    files.push({
      id,
      name,
      mimeType,
      sizeBytes: record.sizeBytes != null && Number.isFinite(size) && size >= 0 ? size : null,
    });
    if (files.length >= MAX_PICKED_FILES) break;
  }

  return files;
}

/** Docs, Sheets and Slides have no file to download. */
export function isGoogleWorkspaceFile(mimeType: string | null): boolean {
  return Boolean(mimeType?.startsWith("application/vnd.google-apps."));
}
