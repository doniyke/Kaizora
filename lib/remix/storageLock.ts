import { supabaseAdmin } from "@/lib/supabaseServer";
import { isStaleStemLock } from "@/lib/remix/stemRules";

/**
 * A create-only marker file: storage refuses to create a file that already
 * exists, so only one request on any server holds it. A marker left by a run
 * that died (older than 10 minutes, by the listing's timestamp, never a
 * possibly cached body) is taken over. Returns false while a live run holds it.
 */
export async function takeStorageLock(bucket: string, folder: string, name: string): Promise<boolean> {
  const path = `${folder}/${name}`;
  const body = Buffer.from(JSON.stringify({ lockedAt: new Date().toISOString() }));
  for (let tries = 0; tries < 2; tries++) {
    const { error } = await supabaseAdmin.storage.from(bucket).upload(path, body, { contentType: "application/json", upsert: false });
    if (!error) return true;
    const { data: files } = await supabaseAdmin.storage.from(bucket).list(folder, { search: name });
    const marker = files?.find((f) => f.name === name);
    if (marker && !isStaleStemLock(marker.updated_at ?? marker.created_at, Date.now())) return false;
    await supabaseAdmin.storage.from(bucket).remove([path]);
  }
  return false;
}

export async function releaseStorageLock(bucket: string, folder: string, name: string): Promise<void> {
  await supabaseAdmin.storage.from(bucket).remove([`${folder}/${name}`]).catch(() => {});
}
