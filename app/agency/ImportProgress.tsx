"use client";

import { formatBytes } from "@/lib/agency/media";
import { relativeTime } from "./ui";

export interface ImportRow {
  id: string;
  source: "upload" | "google_drive" | "dropbox" | "s3";
  label: string | null;
  status: string;
  files_discovered: number;
  files_ingested: number;
  files_duplicate: number;
  files_skipped: number;
  files_failed: number;
  bytes_ingested: number;
  error: string | null;
  created_at: string;
  completed_at: string | null;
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
  completed: "Done",
  completed_with_errors: "Done, with errors",
  failed: "Failed",
  cancelled: "Cancelled",
};

export function importIsActive(row: ImportRow): boolean {
  return row.status === "pending" || row.status === "processing";
}

/** One import: what was found, what came in, what was a duplicate or failed. */
export function ImportProgressRow({ row }: { row: ImportRow }) {
  const handled = row.files_ingested + row.files_duplicate + row.files_skipped + row.files_failed;
  const percent = row.files_discovered > 0 ? Math.min(100, Math.round((handled / row.files_discovered) * 100)) : 0;
  const active = importIsActive(row);

  return (
    <div className="py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm text-white">
          {row.label || SOURCE_LABELS[row.source]}
          <span className="ml-2 text-xs text-gray-500">
            {SOURCE_LABELS[row.source]} · {relativeTime(row.created_at)}
          </span>
        </p>
        <p className={`text-xs ${row.status === "failed" ? "text-red-300" : active ? "text-amber-200" : "text-gray-400"}`}>
          {STATUS_LABELS[row.status] ?? row.status}
          {active && row.files_discovered > 0 ? ` · ${percent}%` : ""}
        </p>
      </div>
      {active && (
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
      <p className="mt-2 text-xs text-gray-400">
        {row.files_discovered.toLocaleString()} found · {row.files_ingested.toLocaleString()} added (
        {formatBytes(row.bytes_ingested)}) · {row.files_duplicate.toLocaleString()} duplicates skipped
        {row.files_skipped > 0 && ` · ${row.files_skipped.toLocaleString()} not importable`}
        {row.files_failed > 0 && <span className="text-red-300"> · {row.files_failed.toLocaleString()} failed</span>}
      </p>
      {row.error && <p className="mt-1 text-xs text-red-300">{row.error}</p>}
    </div>
  );
}
