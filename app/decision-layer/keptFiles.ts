// The files a decision was made on, kept in this browser (Charles 2026-11-21: "When you leave the decision
// layer and go back the image is no longer there", and then "Fix it in the Remix Studio" wrote the plan
// but couldn't send the video). The decision came back from the session; the file, held only in the
// page's memory, did not. Now the last decision's files are kept in IndexedDB (lib/browserFiles.ts), on
// this device only (a past decision on the server still keeps the findings, not the file), and put back
// with the decision.

import { browserFileStore } from "@/lib/browserFiles";

export type KeptFile = { file: File; role: "primary" | "supporting"; type: string };

const store = browserFileStore<{ role: "primary" | "supporting"; kind: string }>({
  db: "kaizora-decision-layer",
  store: "files",
  key: "current",
  // Kept for a day: long enough to come back to, never a forgotten store of someone's videos.
  maxAgeMs: 24 * 60 * 60 * 1000,
  // Larger sets aren't kept (the browser's own quota would refuse them anyway).
  maxBytes: 500 * 1024 * 1024,
});

/** Keeps these files as the current decision's (replacing the last set). Never throws. */
export async function keepFiles(files: KeptFile[]): Promise<void> {
  if (files.length) await store.keep(files.map((f) => ({ file: f.file, meta: { role: f.role, kind: f.type } })));
}

/** The current decision's files (same name, size and date: the same file to the stale check), or null. */
export async function loadKeptFiles(now = Date.now()): Promise<KeptFile[] | null> {
  const kept = await store.load(now);
  return kept ? kept.map((k) => ({ file: k.file, role: k.meta.role, type: k.meta.kind })) : null;
}

/** Forgets the kept files (a new decision starts). Never throws. */
export async function forgetKeptFiles(): Promise<void> {
  await store.forget();
}
