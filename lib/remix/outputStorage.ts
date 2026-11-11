import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { fetchWithLimit } from "@/lib/remix/safeFetch";
import type { RemixMediaKind } from "@/lib/remix/sourceAccess";
import { storedMediaType } from "@/lib/remix/mediaTypes";
import { expectMedia } from "@/lib/remix/fileSniff";

/** Private bucket holding generated results under `<userId>/` (see migration). */
export const REMIX_OUTPUTS_BUCKET = "remix-outputs";

// Long enough to review and save; the file itself stays until cleaned up.
const SIGNED_URL_SECONDS = 24 * 60 * 60;
const MAX_OUTPUT_BYTES = 200 * 1024 * 1024;

export type StoredRemixOutput = { path: string; url: string };

/** Uploads result bytes to the user's folder and returns a signed URL. */
export async function storeRemixOutputBuffer(
  userId: string,
  buffer: Buffer,
  kind: RemixMediaKind,
  mime?: string | null,
): Promise<StoredRemixOutput> {
  // Trust the bytes, not the reported type: a wrong or broken file is never stored.
  const sniffed = expectMedia(buffer, kind);
  if (!sniffed) throw new Error(`The result is not a valid ${kind} file (reported ${mime || "no type"}).`);
  const { mime: contentType, ext } = storedMediaType(kind, sniffed.mime);
  const path = `${userId}/${randomUUID()}.${ext}`;

  const { error: uploadError } = await supabaseAdmin.storage
    .from(REMIX_OUTPUTS_BUCKET)
    .upload(path, buffer, { contentType });
  if (uploadError) throw new Error(`Output upload failed: ${uploadError.message}`);

  const { data, error } = await supabaseAdmin.storage
    .from(REMIX_OUTPUTS_BUCKET)
    .createSignedUrl(path, SIGNED_URL_SECONDS);
  if (error || !data?.signedUrl) {
    throw new Error(`Output signed URL failed: ${error?.message || "missing URL"}`);
  }

  return { path, url: data.signedUrl };
}

/**
 * Stores a provider result (URL or data: URI) in the user's folder. The URL
 * comes from a provider response, never from the browser.
 */
export async function storeRemixOutput(
  userId: string,
  resultUrl: string,
  kind: RemixMediaKind,
): Promise<StoredRemixOutput> {
  const { buffer, mime } = await fetchWithLimit(resultUrl, MAX_OUTPUT_BYTES);
  if (buffer.length === 0) throw new Error("Provider returned an empty output");
  return storeRemixOutputBuffer(userId, buffer, kind, mime);
}

