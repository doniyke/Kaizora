// Photos a visitor adds on the landing page before they have an account (Davis 2026-11-21: "the goal is
// to get people in, they try things out on the home screen before sign in or sign up"; Charles: "maybe
// we can give them one character, one product, one outfit, and one style"). Up to four: a person, a
// product, an outfit, a style. They stay in this browser (lib/browserFiles.ts) through sign-up, and the
// studio adds them as the first project's elements, so nothing is chosen twice.

import { browserFileStore } from "./browserFiles.ts";

/** One each: a person, a product, an outfit, a style. */
export const MAX_VISITOR_PHOTOS = 4;
/** A phone photo is a few MB; the studio's own limit for a picture is larger. */
export const MAX_VISITOR_PHOTO_BYTES = 15 * 1024 * 1024;
const PICTURE = /^image\/(jpeg|png|webp|heic|heif)$/i;

const store = browserFileStore<null>({
  db: "kaizora-landing",
  store: "files",
  key: "visitor-photos",
  // As long as a started prompt waits (lib/landingPending.ts), with room to confirm an email.
  maxAgeMs: 24 * 60 * 60 * 1000,
  maxBytes: MAX_VISITOR_PHOTOS * MAX_VISITOR_PHOTO_BYTES,
});

/**
 * The photos kept after adding `picked` to `current`: pictures only, each under the size limit, at most
 * four in all (the first ones win). Pure.
 */
export function mergeVisitorPhotos(current: File[], picked: File[]): { kept: File[]; skipped: number } {
  const ok = picked.filter((f) => PICTURE.test(f.type) && f.size > 0 && f.size <= MAX_VISITOR_PHOTO_BYTES);
  const kept = [...current, ...ok].slice(0, MAX_VISITOR_PHOTOS);
  return { kept, skipped: picked.length - (kept.length - current.length) };
}

export async function keepVisitorPhotos(files: File[]): Promise<void> {
  await store.keep(files.map((file) => ({ file, meta: null })));
}

export async function loadVisitorPhotos(): Promise<File[]> {
  return ((await store.load()) ?? []).map((k) => k.file);
}

export async function forgetVisitorPhotos(): Promise<void> {
  await store.forget();
}
