// Where resumable (TUS) uploads go. Shared by the browser importer and the
// server-side workers, so it imports nothing.

/** Supabase requires resumable uploads in exactly 6 MB chunks. */
export const TUS_CHUNK_SIZE = 6 * 1024 * 1024;

export const LIBRARY_BUCKET = "agency-library";

/**
 * Hosted projects get the direct storage hostname, which Supabase recommends
 * for large uploads (it skips the API gateway). Self-hosted and local
 * projects keep the regular URL.
 */
export function resumableUploadEndpoint(supabaseUrl: string): string {
  const url = new URL(supabaseUrl);
  const hosted = url.hostname.match(/^([a-z0-9]+)\.supabase\.co$/i);
  if (hosted) {
    return `https://${hosted[1]}.storage.supabase.co/storage/v1/upload/resumable`;
  }
  return `${url.origin}/storage/v1/upload/resumable`;
}
