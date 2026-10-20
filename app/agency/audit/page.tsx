"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { agencyFetch, postJson } from "@/lib/agency/client";
import { useAgency } from "../context";
import {
  compactNumber,
  EmptyState,
  Notice,
  Panel,
  relativeTime,
  secondaryButtonClass,
  StatTile,
} from "../ui";
import { AuditChart, fillDays, type DayCounts } from "./AuditChart";

interface FlaggedAsset {
  id: string;
  title: string | null;
  file_name: string;
  modality: string;
  thumbnail_url: string | null;
  source_path: string;
  last_audited_at: string | null;
  audit_issues: Array<{ issue: string; severity: string; repaired: boolean; detail: string }>;
}

interface AuditReport {
  days: number;
  stats: Record<string, number>;
  by_issue: Record<string, { repaired: number; flagged: number }>;
  by_day: DayCounts[];
  events_truncated: boolean;
  needs_attention: FlaggedAsset[];
}

const RANGES = [7, 30, 90];

const ISSUE_LABELS: Record<string, string> = {
  unreadable: "Unreadable files",
  corrupt: "Corrupt files",
  truncated: "Truncated files",
  bad_codec: "Codecs browsers can't play",
  not_streamable: "Not streamable (index at end)",
  missing_metadata: "Missing metadata",
  missing_thumbnail: "Missing previews",
  duplicate: "Possible duplicates",
  wrong_aspect: "Wrong shape for where it's going (note)",
  low_resolution: "Below the required resolution (note)",
  loudness: "Audio too loud or quiet (note)",
};

function csvCell(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export default function AgencyAuditPage() {
  const { account } = useAgency();
  const [days, setDays] = useState(30);
  const [report, setReport] = useState<AuditReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    agencyFetch<AuditReport>(`/api/agency/audit?days=${days}`)
      .then((data) => {
        if (cancelled) return;
        setReport(data);
        setError(null);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [days, version]);

  // Refetch keeps the current report on screen, dimmed, until the new one lands.
  const reload = () => {
    setLoading(true);
    setVersion((v) => v + 1);
  };

  const chooseRange = (range: number) => {
    if (range === days) return;
    setLoading(true);
    setDays(range);
  };

  const act = async (id: string, action: "acknowledge" | "audit") => {
    setBusyId(id);
    try {
      await postJson(`/api/agency/library/${id}`, { action });
      reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const downloadCsv = () => {
    if (!report) return;
    const rows = [
      ["asset_id", "title", "folder", "issues", "details", "last_audited"],
      ...report.needs_attention.map((asset) => {
        const open = asset.audit_issues.filter((issue) => !issue.repaired);
        return [
          asset.id,
          asset.title || asset.file_name,
          asset.source_path,
          open.map((issue) => ISSUE_LABELS[issue.issue] ?? issue.issue).join("; "),
          open.map((issue) => issue.detail).join(" | "),
          asset.last_audited_at ?? "",
        ];
      }),
    ];
    const blob = new Blob([rows.map((row) => row.map(csvCell).join(",")).join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `kaizora-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const stats = report?.stats ?? {};
  const issueRows = Object.entries(report?.by_issue ?? {}).sort(
    ([, a], [, b]) => b.repaired + b.flagged - (a.repaired + a.flagged),
  );

  return (
    <div className="space-y-4 md:space-y-6">
      {/* Range first, one row, scoping everything below. */}
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Time range">
        {RANGES.map((range) => (
          <button
            key={range}
            type="button"
            onClick={() => chooseRange(range)}
            aria-pressed={days === range}
            className={`rounded-full px-4 py-1.5 text-sm transition-colors ${
              days === range ? "bg-white/10 text-white" : "text-gray-400 hover:bg-white/5 hover:text-white"
            }`}
          >
            {days === range && <span aria-hidden>✓ </span>}Last {range} days
          </button>
        ))}
        <span className="ml-auto text-xs text-gray-500">
          The audit agent re-checks every asset every {account.audit_interval_hours} h
        </span>
      </div>

      {error && <Notice tone="error">{error}</Notice>}

      {!report ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24 bg-white/10" />
          ))}
        </div>
      ) : (
        <div className={`space-y-4 md:space-y-6 ${loading ? "opacity-60" : ""}`}>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4">
            <StatTile label="Healthy" value={compactNumber(stats.health_ok)} />
            <StatTile label="Repaired automatically" value={compactNumber(stats.health_repaired)} note="Originals kept" />
            <StatTile label="Need attention" value={compactNumber(stats.health_flagged)} note="Can't be fixed automatically" />
            <StatTile label="Not audited yet" value={compactNumber(stats.health_unchecked)} />
          </div>

          <Panel title="What the audit agent did" description={`Repairs and new flags per day, last ${report.days} days`}>
            <AuditChart data={fillDays(report.by_day, report.days)} />
            {report.events_truncated && (
              <p className="mt-2 text-xs text-gray-500">Showing the most recent 5,000 events in this range.</p>
            )}
          </Panel>

          <div className="grid gap-4 lg:grid-cols-[1fr_2fr] lg:gap-6">
            <Panel title="By problem">
              {issueRows.length === 0 ? (
                <EmptyState title="Nothing found in this range" />
              ) : (
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="text-xs text-gray-500">
                      <th className="pb-2 font-normal">Problem</th>
                      <th className="pb-2 text-right font-normal">Repaired</th>
                      <th className="pb-2 text-right font-normal">Flagged</th>
                    </tr>
                  </thead>
                  <tbody className="tabular-nums">
                    {issueRows.map(([issue, counts]) => (
                      <tr key={issue} className="border-t border-white/5">
                        <td className="py-2 text-gray-300">{ISSUE_LABELS[issue] ?? issue}</td>
                        <td className="py-2 text-right text-gray-200">{counts.repaired.toLocaleString()}</td>
                        <td className="py-2 text-right text-gray-200">{counts.flagged.toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Panel>

            <Panel
              title="Needs a person"
              description="Problems the agent won't fix on its own — damaged files to re-supply, or duplicates to decide on."
              actions={
                report.needs_attention.length > 0 && (
                  <>
                    <button type="button" className={secondaryButtonClass} onClick={downloadCsv}>
                      Download CSV
                    </button>
                    <Link href="/agency/library?health=flagged" className={secondaryButtonClass}>
                      Open in library
                    </Link>
                  </>
                )
              }
            >
              {report.needs_attention.length === 0 ? (
                <EmptyState title="Nothing needs attention">Everything the agent found, it fixed.</EmptyState>
              ) : (
                <ul className="divide-y divide-white/10">
                  {report.needs_attention.map((asset) => {
                    const open = asset.audit_issues.filter((issue) => !issue.repaired);
                    return (
                      <li key={asset.id} className="flex gap-3 py-3">
                        <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-black/50">
                          {asset.thumbnail_url && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={asset.thumbnail_url} alt="" className="h-full w-full object-cover" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm text-white">{asset.title || asset.file_name}</p>
                          <p className="truncate text-xs text-gray-500">
                            {asset.source_path || "—"} · checked {relativeTime(asset.last_audited_at)}
                          </p>
                          {open.map((issue, index) => (
                            <p key={`${issue.issue}-${index}`} className="mt-1 text-xs text-amber-200">
                              <span aria-hidden>! </span>
                              {ISSUE_LABELS[issue.issue] ?? issue.issue}
                              <span className="text-gray-500"> — {issue.detail}</span>
                            </p>
                          ))}
                        </div>
                        <div className="flex shrink-0 flex-col gap-1.5">
                          <button
                            type="button"
                            className="rounded-full border border-white/15 px-3 py-1 text-xs text-gray-200 hover:border-white/30 disabled:opacity-50"
                            disabled={busyId === asset.id}
                            onClick={() => act(asset.id, "acknowledge")}
                          >
                            Accept
                          </button>
                          <button
                            type="button"
                            className="rounded-full border border-white/15 px-3 py-1 text-xs text-gray-200 hover:border-white/30 disabled:opacity-50"
                            disabled={busyId === asset.id}
                            onClick={() => act(asset.id, "audit")}
                          >
                            Re-check
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}
