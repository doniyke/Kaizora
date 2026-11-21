// The files a decision was made on, kept in this browser (Charles 2026-11-21: "When you leave the decision
// layer and go back the image is no longer there", and then "Fix it in the Remix Studio" wrote the plan
// but couldn't send the video). The decision came back from the session; the file, held only in the
// page's memory, did not. Now the last decision's files are kept in IndexedDB, on this device only (a
// past decision on the server still keeps the findings, not the file), and put back with the decision.

const DB_NAME = "kaizora-decision-layer";
const STORE = "files";
const KEY = "current";
/** Kept for a day: long enough to come back to, never a forgotten store of someone's videos. */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Larger sets aren't kept (the browser's own quota would refuse them anyway). */
const MAX_BYTES = 500 * 1024 * 1024;

export type KeptFile = { file: File; role: "primary" | "supporting"; type: string };

type Stored = { at: number; files: Array<{ name: string; type: string; lastModified: number; role: "primary" | "supporting"; kind: string; blob: Blob }> };

function open(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  const db = await open();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const req = fn(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    } finally {
      db.close();
    }
  });
}

/** Keeps these files as the current decision's (replacing the last set). Never throws. */
export async function keepFiles(files: KeptFile[]): Promise<void> {
  if (!files.length || files.reduce((n, f) => n + f.file.size, 0) > MAX_BYTES) return;
  const value: Stored = {
    at: Date.now(),
    files: files.map((f) => ({ name: f.file.name, type: f.file.type, lastModified: f.file.lastModified, role: f.role, kind: f.type, blob: f.file })),
  };
  await run("readwrite", (s) => s.put(value, KEY));
}

/** The current decision's files, or null (none kept, too old, or no storage here). Never throws. */
export async function loadKeptFiles(now = Date.now()): Promise<KeptFile[] | null> {
  const value = (await run("readonly", (s) => s.get(KEY))) as Stored | null | undefined;
  if (!value || !Array.isArray(value.files) || !value.files.length || now - value.at > MAX_AGE_MS) return null;
  try {
    return value.files.map((f) => ({
      file: new File([f.blob], f.name, { type: f.type, lastModified: f.lastModified }),
      role: f.role,
      type: f.kind,
    }));
  } catch {
    return null;
  }
}

/** Forgets the kept files (a new decision starts). Never throws. */
export async function forgetKeptFiles(): Promise<void> {
  await run("readwrite", (s) => s.delete(KEY));
}
