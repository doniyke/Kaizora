"use client";

import Link from "next/link";
import { formatBytes } from "@/lib/agency/media";
import { relativeTime } from "./ui";

export interface ImportRow {
  id: string;
  source: "upload" | "google_drive" | "dropbox" | "s3";
  label: string | null;
  status: string;
  keep_private?: boolean;
  files_discovered: number;
  files_ingested: number;
  files_duplicate: number;
  files_skipped: number;
  files_failed: number;
  bytes_ingested: number;
  error: string | null;
  created_at: string;
  completed_at: string | null;
  /** How far the imported files have got: analyzed, audited. */
  progress?: { total: number; ready: number; in_progress: number; failed: number; audited: number };
}

const SOURCE_LABELS: Record<ImportRow["source"], string> = {
  upload: "Upload",
  google_drive: "Google Drive",
  dropbox: "Dropbox",
  s3: "Amazon S3",
};

const STATUS_LABELS: Record<string, string> = {
  pending: "Waiting for uploads",
  processing: "Importing",
  completed: "Imported",
  completed_with_errors: "Imported, with errors",
  failed: "Failed",
  cancelled: "Cancelled",
};

export function importIsActive(row: ImportRow): boolean {
  return row.status === "pending" || row.status === "processing" || (row.progress?.in_progress ?? 0) > 0;
}

type StageState = "done" | "active" | "waiting" | "error";

function Stage({ step, name, detail, state }: { step: number; name: string; detail: string; state: StageState }) {
  const ring = {
    done: "border-emerald-400/60 bg-emerald-400/15 text-emerald-200",
    active: "border-amber-300/60 bg-amber-300/10 text-amber-100",
    waiting: "border-white/15 text-gray-500",
    error: "border-red-400/60 bg-red-500/10 text-red-200",
  }[state];
  return (
    <li className="flex min-w-0 items-start gap-2">
      <span
        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] ${ring}`}
        aria-hidden
      >
        {state === "done" ? "✓" : state === "error" ? "!" : step}
      </span>
      <span className="min-w-0">
        <span className={`block text-xs ${state === "waiting" ? "text-gray-500" : "text-gray-200"}`}>{name}</span>
        <span className="block text-[11px] text-gray-500">{detail}</span>
      </span>
    </li>
  );
}

/** One import, end to end: files coming in, then analyzed, then audited. */
export function ImportProgressRow({ row }: { row: ImportRow }) {
  const handled = row.files_ingested + row.files_duplicate + row.files_skipped + row.files_failed;
  const percent = row.files_discovered > 0 ? Math.min(100, Math.round((handled / row.files_discovered) * 100)) : 0;
  const importing = row.status === "pending" || row.status === "processing";
  const progress = row.progress ?? { total: 0, ready: 0, in_progress: 0, failed: 0, audited: 0 };
  const analyzed = progress.ready + progress.failed;

  const importState: StageState =
    row.status === "failed" ? "error" : importing ? "active" : "done";
  const analysisState: StageState =
    progress.total === 0
      ? importing ? "waiting" : "done"
      : progress.in_progress > 0 || importing
        ? "active"
        : progress.failed > 0 && progress.ready === 0
          ? "error"
          : "done";
  const auditState: StageState =
    progress.total === 0
      ? importing ? "waiting" : "done"
      : progress.audited >= progress.ready && analysisState === "done"
        ? "done"
        : progress.audited > 0 || analysisState === "done"
          ? "active"
          : "waiting";

  return (
    <div className="py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm text-white">
          {row.label || SOURCE_LABELS[row.source]}
          <span className="ml-2 text-xs text-gray-500">
            {SOURCE_LABELS[row.source]} · {relativeTime(row.created_at)}
          </span>
          {row.keep_private && (
            <span className="ml-2 rounded-full border border-sky-400/40 px-2 py-0.5 text-[11px] text-sky-200">
              <span aria-hidden>🔒 </span>Private
            </span>
          )}
        </p>
        <p className={`text-xs ${row.status === "failed" ? "text-red-300" : importing ? "text-amber-200" : "text-gray-400"}`}>
          {STATUS_LABELS[row.status] ?? row.status}
          {importing && row.files_discovered > 0 ? ` · ${percent}%` : ""}
        </p>
      </div>

      {importing && (
        <div
          className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-label="Import progress"
        >
          <div className="h-full rounded-full bg-red-500 transition-all" style={{ width: `${Math.max(percent, 2)}%` }} />
        </div>
      )}

      <ol className="mt-3 grid gap-2 sm:grid-cols-3" aria-label="Where this import is up to">
        <Stage
          step={1}
          name="Import agent"
          state={importState}
          detail={
            row.status === "pending"
              ? "Waiting for your upload"
              : `${row.files_ingested.toLocaleString("en-US")} added · ${row.files_duplicate.toLocaleString("en-US")} duplicates skipped`
          }
        />
        <Stage
          step={2}
          name="Decision Layer agent"
          state={analysisState}
          detail={
            progress.total === 0
              ? "Starts as files arrive"
              : `${analyzed.toLocaleString("en-US")} of ${progress.total.toLocaleString("en-US")} analyzed${
                  progress.failed > 0 ? ` · ${progress.failed.toLocaleString("en-US")} failed` : ""
                }`
          }
        />
        <Stage
          step={3}
          name="Audit agent"
          state={auditState}
          detail={
            progress.total === 0
              ? "Checks each file once it's analyzed"
              : `${progress.audited.toLocaleString("en-US")} of ${progress.ready.toLocaleString("en-US")} audited`
          }
        />
      </ol>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-gray-500">
          {row.files_discovered.toLocaleString("en-US")} found · {formatBytes(row.bytes_ingested)}
          {row.files_skipped > 0 && ` · ${row.files_skipped.toLocaleString("en-US")} not importable`}
          {row.files_failed > 0 && <span className="text-red-300"> · {row.files_failed.toLocaleString("en-US")} failed to import</span>}
        </p>
        {progress.total > 0 && (
          <Link href={`/agency/library?import=${row.id}`} className="text-xs text-red-300 hover:text-red-200">
            View files →
          </Link>
        )}
      </div>
      {row.error && <p className="mt-1 text-xs text-red-300">{row.error}</p>}
    </div>
  );
}
