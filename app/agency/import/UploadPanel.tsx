"use client";

import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import * as tus from "tus-js-client";
import { accessToken, postJson } from "@/lib/agency/client";
import {
  folderPathOf,
  formatBytes,
  libraryObjectPath,
  mimeTypeFor,
  shouldSkipEntry,
} from "@/lib/agency/media";
import { LIBRARY_BUCKET, resumableUploadEndpoint, TUS_CHUNK_SIZE } from "@/lib/agency/uploadEndpoint";
import { useAgency } from "../context";
import { inputClass, Notice, Panel, primaryButtonClass, secondaryButtonClass } from "../ui";
import { ClientCampaign } from "./ClientCampaign";
import { KeepPrivate } from "./KeepPrivate";

interface SelectedFile {
  file: File;
  /** Path inside the dropped folder, e.g. "Campaign/Shots/hero.jpg". */
  relativePath: string;
  /** Identifies the same file when it is chosen again to resume. */
  key: string;
}

interface PendingEntry {
  key: string;
  name: string;
  objectName: string;
  folderPath: string;
  done: boolean;
}

interface PendingUpload {
  importId: string;
  label: string;
  entries: PendingEntry[];
}

const PENDING_KEY = "kz_agency_pending_upload";
const CONCURRENCY = 3;
const REGISTER_BATCH = 25;
const PUBLISH_EVERY_MS = 250;

function readPending(): PendingUpload | null {
  try {
    const raw = window.localStorage.getItem(PENDING_KEY);
    return raw ? (JSON.parse(raw) as PendingUpload) : null;
  } catch {
    return null;
  }
}

function writePending(value: PendingUpload | null) {
  try {
    if (value) window.localStorage.setItem(PENDING_KEY, JSON.stringify(value));
    else window.localStorage.removeItem(PENDING_KEY);
  } catch {
    // Too many files to remember (storage quota): resuming after a refresh
    // won't be offered, but this session's upload carries on.
  }
}

function selection(file: File, relativePath: string): SelectedFile {
  return { file, relativePath, key: `${relativePath}|${file.size}|${file.lastModified}` };
}

/** Folders dropped on the page: walk them (entries must be taken before any await). */
async function filesFromDrop(event: DragEvent): Promise<SelectedFile[]> {
  const entries = Array.from(event.dataTransfer.items)
    .map((item) => item.webkitGetAsEntry?.())
    .filter((entry): entry is FileSystemEntry => Boolean(entry));

  if (entries.length === 0) {
    return Array.from(event.dataTransfer.files).map((file) => selection(file, file.name));
  }

  const out: SelectedFile[] = [];
  const walk = async (entry: FileSystemEntry, prefix: string): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) =>
        (entry as FileSystemFileEntry).file(resolve, reject),
      );
      out.push(selection(file, `${prefix}${file.name}`));
      return;
    }
    if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      // readEntries returns at most ~100 at a time; keep reading until empty.
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
          reader.readEntries(resolve, reject),
        );
        if (batch.length === 0) break;
        for (const child of batch) await walk(child, `${prefix}${entry.name}/`);
      }
    }
  };
  for (const entry of entries) await walk(entry, "");
  return out;
}

interface RunState {
  total: number;
  totalBytes: number;
  done: number;
  failed: number;
  bytesSent: number;
  active: Array<{ name: string; percent: number }>;
  errors: string[];
  finished: boolean;
  paused: boolean;
}

type Outcome = "done" | "failed" | "paused";

export function UploadPanel({
  onImportChanged,
  initialProject,
}: {
  onImportChanged: () => void;
  /** The client and campaign to start with (from a client's workspace). */
  initialProject?: { client: string; campaign: string };
}) {
  const { userId } = useAgency();
  const [files, setFiles] = useState<SelectedFile[]>([]);
  const [label, setLabel] = useState("");
  const [keepPrivate, setKeepPrivate] = useState(false);
  const [project, setProject] = useState(initialProject ?? { client: "", campaign: "" });
  const [dragging, setDragging] = useState(false);
  // The agency pages only render in the browser (after the access check), so
  // localStorage is available on first render.
  const [pending, setPending] = useState<PendingUpload | null>(() =>
    typeof window === "undefined" ? null : readPending(),
  );
  const [run, setRun] = useState<RunState | null>(null);
  const [error, setError] = useState<string | null>(null);
  // In-flight uploads and how to settle each one, so Pause can stop them all.
  const activeRef = useRef<Map<string, { upload: tus.Upload; settle: (outcome: Outcome) => void }>>(new Map());
  const pausedRef = useRef(false);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    // Folder picking is a non-standard attribute React doesn't type.
    folderInputRef.current?.setAttribute("webkitdirectory", "");
  }, []);

  const addFiles = useCallback((incoming: SelectedFile[]) => {
    const useful = incoming.filter((item) => !shouldSkipEntry(item.relativePath));
    setFiles((current) => {
      const seen = new Set(current.map((item) => item.key));
      return [...current, ...useful.filter((item) => !seen.has(item.key))];
    });
  }, []);

  const totalBytes = files.reduce((sum, item) => sum + item.file.size, 0);
  const uploading = Boolean(run && !run.finished);

  const start = async (resume: PendingUpload | null) => {
    if (files.length === 0) return;
    setError(null);
    pausedRef.current = false;

    let importId: string;
    if (resume) {
      importId = resume.importId;
    } else {
      try {
        const created = await postJson<{ import: { id: string } }>("/api/agency/imports", {
          source: "upload",
          label: label.trim() || null,
          keep_private: keepPrivate,
          client_name: project.client,
          campaign_name: project.campaign,
        });
        importId = created.import.id;
      } catch (err) {
        setError((err as Error).message);
        return;
      }
    }

    const entries: PendingEntry[] = resume ? resume.entries.map((entry) => ({ ...entry })) : [];
    const byKey = new Map(entries.map((entry) => [entry.key, entry]));
    for (const item of files) {
      if (byKey.has(item.key)) continue;
      const entry: PendingEntry = {
        key: item.key,
        name: item.file.name,
        objectName: libraryObjectPath(userId, importId, crypto.randomUUID(), item.file.name),
        folderPath: folderPathOf(item.relativePath),
        done: false,
      };
      byKey.set(item.key, entry);
      entries.push(entry);
    }
    const state: PendingUpload = { importId, label: resume?.label ?? label, entries };
    writePending(state);
    setPending(state);

    const queue = files.filter((item) => !byKey.get(item.key)!.done);
    const queueBytes = queue.reduce((sum, item) => sum + item.file.size, 0);
    const sentByKey = new Map<string, number>();
    const uploadingNow = new Map<string, SelectedFile>();
    const errors: string[] = [];
    let bytesSent = 0;
    let done = files.length - queue.length;
    let failed = 0;
    let toRegister: PendingEntry[] = [];
    let lastPublish = 0;

    const publish = (force = false) => {
      const now = Date.now();
      if (!force && now - lastPublish < PUBLISH_EVERY_MS) return;
      lastPublish = now;
      setRun({
        total: files.length,
        totalBytes: queueBytes,
        done,
        failed,
        bytesSent,
        active: Array.from(uploadingNow.values())
          .slice(0, 5)
          .map((item) => ({
            name: item.relativePath,
            percent: item.file.size ? Math.round(((sentByKey.get(item.key) ?? 0) / item.file.size) * 100) : 100,
          })),
        errors: errors.slice(-5),
        finished: false,
        paused: false,
      });
    };

    const register = async (force = false) => {
      if (toRegister.length === 0 || (!force && toRegister.length < REGISTER_BATCH)) return;
      const batch = toRegister;
      toRegister = [];
      try {
        await postJson(`/api/agency/imports/${importId}/files`, {
          files: batch.map((entry) => ({
            object_path: entry.objectName,
            file_name: entry.name,
            folder_path: entry.folderPath,
            mime_type: mimeTypeFor(entry.name),
          })),
        });
        for (const entry of batch) entry.done = true;
        writePending(state);
        onImportChanged();
      } catch (err) {
        // Put them back; the final flush tries again.
        toRegister = [...batch, ...toRegister];
        errors.push(`Couldn't queue uploaded files: ${(err as Error).message}`);
      }
    };

    const setSent = (key: string, sent: number) => {
      bytesSent += sent - (sentByKey.get(key) ?? 0);
      sentByKey.set(key, sent);
    };

    const uploadOne = (item: SelectedFile) =>
      new Promise<void>((resolve) => {
        const entry = byKey.get(item.key)!;
        let settled = false;
        const settle = (outcome: Outcome, message?: string) => {
          if (settled) return;
          settled = true;
          activeRef.current.delete(item.key);
          uploadingNow.delete(item.key);
          if (outcome === "done") {
            setSent(item.key, item.file.size);
            done += 1;
            toRegister.push(entry);
          } else if (outcome === "failed") {
            failed += 1;
            if (message) errors.push(`${item.relativePath}: ${message}`);
          }
          publish(true);
          resolve();
        };

        const upload = new tus.Upload(item.file, {
          endpoint: resumableUploadEndpoint(process.env.NEXT_PUBLIC_SUPABASE_URL!),
          chunkSize: TUS_CHUNK_SIZE,
          retryDelays: [0, 3000, 5000, 10000, 20000],
          uploadDataDuringCreation: true,
          removeFingerprintOnSuccess: true,
          // Tie resumability to this import's object, so re-choosing the file
          // after a refresh continues the same upload.
          fingerprint: async () => `kz|${importId}|${entry.objectName}`,
          headers: { "x-upsert": "false" },
          metadata: {
            bucketName: LIBRARY_BUCKET,
            objectName: entry.objectName,
            contentType: item.file.type || mimeTypeFor(item.file.name),
            cacheControl: "3600",
          },
          // A fresh token on every request: a multi-hour upload outlives one.
          onBeforeRequest: async (request) => {
            const token = await accessToken();
            if (token) request.setHeader("authorization", `Bearer ${token}`);
          },
          onProgress: (sent) => {
            setSent(item.key, sent);
            publish();
          },
          onSuccess: () => settle("done"),
          onError: (err) => {
            const status = (err as tus.DetailedError).originalResponse?.getStatus();
            // Already fully uploaded before a refresh: nothing left to send.
            if (status === 409) settle("done");
            else settle("failed", err.message.split("\n")[0].slice(0, 160));
          },
        });

        activeRef.current.set(item.key, { upload, settle });
        uploadingNow.set(item.key, item);
        upload
          .findPreviousUploads()
          .then((previous) => {
            if (settled) return;
            if (previous.length > 0) upload.resumeFromPreviousUpload(previous[0]);
            upload.start();
          })
          .catch(() => {
            if (!settled) upload.start();
          });
      });

    publish(true);
    let next = 0;
    const lane = async () => {
      while (next < queue.length && !pausedRef.current) {
        const item = queue[next];
        next += 1;
        await uploadOne(item);
        await register();
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, lane));
    await register(true);
    if (toRegister.length > 0) await register(true);

    const paused = pausedRef.current;
    setRun({
      total: files.length,
      totalBytes: queueBytes,
      done,
      failed,
      bytesSent,
      active: [],
      errors: errors.slice(-5),
      finished: true,
      paused,
    });
    if (!paused && failed === 0 && toRegister.length === 0) {
      writePending(null);
      setPending(null);
      setFiles([]);
      setLabel("");
      setKeepPrivate(false);
    }
    onImportChanged();
  };

  const pause = () => {
    pausedRef.current = true;
    for (const { upload, settle } of activeRef.current.values()) {
      // abort() keeps the server-side upload, so it can be resumed later.
      void upload.abort();
      settle("paused");
    }
  };

  const forgetPending = () => {
    writePending(null);
    setPending(null);
  };

  const matchingResume =
    pending && files.some((item) => pending.entries.some((entry) => entry.key === item.key && !entry.done));
  const sentPercent = run && run.totalBytes > 0 ? Math.min(100, Math.round((run.bytesSent / run.totalBytes) * 100)) : 0;

  return (
    <Panel
      title="Upload files or archives"
      description="Drop folders, files or .zip archives of any size. Uploads resume if the connection drops, and zips are unpacked on our side."
    >
      {pending && !uploading && (
        <div className="mb-4">
          <Notice>
            You have an unfinished upload ({pending.entries.filter((entry) => entry.done).length} of{" "}
            {pending.entries.length} files done). Choose the same files again to pick up where it stopped.{" "}
            <button type="button" onClick={forgetPending} className="underline underline-offset-2 hover:text-white">
              Forget it
            </button>
          </Notice>
        </div>
      )}

      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          if (uploading) return;
          filesFromDrop(event).then(addFiles).catch((err) => setError((err as Error).message));
        }}
        className={`rounded-2xl border-2 border-dashed px-4 py-10 text-center transition-colors ${
          dragging ? "border-red-500 bg-[#121214]" : "border-white/15"
        }`}
      >
        <p className="text-sm text-gray-200">Drag folders, files or zip archives here</p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <label className={`${secondaryButtonClass} cursor-pointer`}>
            Choose files
            <input
              type="file"
              multiple
              className="sr-only"
              disabled={uploading}
              onChange={(event) => {
                addFiles(Array.from(event.target.files ?? []).map((file) => selection(file, file.name)));
                event.target.value = "";
              }}
            />
          </label>
          <label className={`${secondaryButtonClass} cursor-pointer`}>
            Choose a folder
            <input
              ref={folderInputRef}
              type="file"
              multiple
              className="sr-only"
              disabled={uploading}
              onChange={(event) => {
                addFiles(
                  Array.from(event.target.files ?? []).map((file) =>
                    selection(file, file.webkitRelativePath || file.name),
                  ),
                );
                event.target.value = "";
              }}
            />
          </label>
        </div>
      </div>

      {files.length > 0 && !uploading && (
        <div className="mt-4 space-y-3">
          <p className="text-sm text-gray-300">
            {files.length.toLocaleString()} {files.length === 1 ? "file" : "files"} selected · {formatBytes(totalBytes)}
          </p>
          {!matchingResume && (
            <input
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder="Name this import (optional), e.g. Summer 2025 campaign"
              className={inputClass}
              maxLength={120}
            />
          )}
          {!matchingResume && <ClientCampaign client={project.client} campaign={project.campaign} onChange={setProject} />}
          {!matchingResume && <KeepPrivate checked={keepPrivate} onChange={setKeepPrivate} />}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primaryButtonClass} onClick={() => start(matchingResume ? pending : null)}>
              {matchingResume ? "Resume upload" : "Start upload"}
            </button>
            <button type="button" className={secondaryButtonClass} onClick={() => setFiles([])}>
              Clear
            </button>
          </div>
        </div>
      )}

      {run && (
        <div className="mt-4 space-y-2" aria-live="polite">
          <div className="flex flex-wrap justify-between gap-2 text-sm">
            <span className="text-gray-200">
              {run.finished ? (run.paused ? "Paused" : "Upload finished") : "Uploading"} · {run.done.toLocaleString()} of{" "}
              {run.total.toLocaleString()} files
              {run.failed > 0 && <span className="text-red-300"> · {run.failed} failed</span>}
            </span>
            <span className="text-gray-400">
              {formatBytes(run.bytesSent)} of {formatBytes(run.totalBytes)}
            </span>
          </div>
          <div
            className="h-1.5 overflow-hidden rounded-full bg-white/10"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={sentPercent}
            aria-label="Upload progress"
          >
            <div className="h-full rounded-full bg-red-500 transition-all" style={{ width: `${Math.max(sentPercent, 1)}%` }} />
          </div>
          {run.active.map((item) => (
            <p key={item.name} className="truncate text-xs text-gray-500">
              {item.percent}% · {item.name}
            </p>
          ))}
          {run.errors.map((message, i) => (
            <p key={i} className="text-xs text-red-300">
              {message}
            </p>
          ))}
          {!run.finished && (
            <button type="button" className={secondaryButtonClass} onClick={pause}>
              Pause
            </button>
          )}
          {run.finished && (run.paused || run.failed > 0) && (
            <p className="text-xs text-gray-400">
              Press Resume upload to carry on — files already uploaded aren&apos;t sent again.
            </p>
          )}
        </div>
      )}

      {error && (
        <div className="mt-4">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
    </Panel>
  );
}
