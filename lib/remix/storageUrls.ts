import { supabaseAdmin } from "@/lib/supabaseServer";

const DEFAULT_SECONDS = 60 * 60;

/**
 * A URL for a stored remix file: the public URL for the public `assets`
 * bucket, a short-lived signed URL for the private buckets. Null when the
 * file cannot be signed (missing or no access).
 */
export async function storageFileUrl(
  bucket: string,
  path: string,
  seconds: number = DEFAULT_SECONDS,
): Promise<string | null> {
  if (bucket === "assets") {
    return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/assets/${path}`;
  }
  const { data } = await supabaseAdmin.storage.from(bucket).createSignedUrl(path, seconds);
  return data?.signedUrl ?? null;
}
