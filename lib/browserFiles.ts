// Files kept in this browser (IndexedDB) across leaving the page, signing up or coming back: the Decision
// Layer's analyzed file (app/decision-layer/keptFiles.ts) and the photos a visitor adds on the landing
// page before they have an account (lib/visitorPhotos.ts). On this device only, for a limited time;
// everything here fails quietly (private mode, no storage): the page simply works without it.

export type StoredFile<M> = { file: File; meta: M };

type Record_<M> = { at: number; files: Array<{ name: string; type: string; lastModified: number; blob: Blob; meta: M }> };

function open(dbName: string, store: string): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(store);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** A named set of files kept for `maxAgeMs`, at most `maxBytes` in all (larger sets aren't kept). */
export function browserFileStore<M>(opts: { db: string; store: string; key: string; maxAgeMs: number; maxBytes: number }) {
  async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
    const db = await open(opts.db, opts.store);
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const req = fn(db.transaction(opts.store, mode).objectStore(opts.store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      } finally {
        db.close();
      }
    });
  }

  return {
    /** Keeps these files (replacing the last set); an empty list forgets them. Never throws. */
    async keep(files: StoredFile<M>[]): Promise<void> {
      if (!files.length) return void (await run("readwrite", (s) => s.delete(opts.key)));
      if (files.reduce((n, f) => n + f.file.size, 0) > opts.maxBytes) return;
      const value: Record_<M> = {
        at: Date.now(),
        files: files.map((f) => ({ name: f.file.name, type: f.file.type, lastModified: f.file.lastModified, blob: f.file, meta: f.meta })),
      };
      await run("readwrite", (s) => s.put(value, opts.key));
    },
    /** The kept files, or null (none, too old, or no storage here). Never throws. */
    async load(now = Date.now()): Promise<StoredFile<M>[] | null> {
      const value = (await run("readonly", (s) => s.get(opts.key))) as Record_<M> | null | undefined;
      if (!value || !Array.isArray(value.files) || !value.files.length || now - value.at > opts.maxAgeMs) return null;
      try {
        return value.files.map((f) => ({ file: new File([f.blob], f.name, { type: f.type, lastModified: f.lastModified }), meta: f.meta }));
      } catch {
        return null;
      }
    },
    /** Forgets them. Never throws. */
    async forget(): Promise<void> {
      await run("readwrite", (s) => s.delete(opts.key));
    },
  };
}
