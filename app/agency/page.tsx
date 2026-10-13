"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { agencyFetch } from "@/lib/agency/client";
import { formatBytes } from "@/lib/agency/media";
import { useAgency } from "./context";
import { importIsActive, ImportProgressRow, type ImportRow } from "./ImportProgress";
import { compactNumber, EmptyState, Notice, Panel, primaryButtonClass, secondaryButtonClass, StatTile } from "./ui";

interface Overview {
  stats: Record<string, number>;
  imports: ImportRow[];
  audit_events_last_7_days: number;
}

const TYPE_ROWS: Array<{ key: string; label: string }> = [
  { key: "image", label: "Images" },
  { key: "video", label: "Video" },
  { key: "audio", label: "Audio" },
  { key: "text", label: "Text & documents" },
  { key: "other", label: "Other files" },
];

export default function AgencyOverviewPage() {
  const { account } = useAgency();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    agencyFetch<Overview>("/api/agency/overview")
      .then((data) => {
        if (cancelled) return;
        setOverview(data);
        setError(null);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [version]);

  // Keep the numbers moving while imports or analysis are in flight.
  const busy = Boolean(
    overview && ((overview.stats.queued ?? 0) > 0 || overview.imports.some(importIsActive)),
  );
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => setVersion((v) => v + 1), 10_000);
    return () => clearInterval(timer);
  }, [busy]);

  if (error && !overview) return <Notice tone="error">{error}</Notice>;
  if (!overview) {
    return (
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <Skeleton key={i} className="h-24 bg-white/10" />
        ))}
      </div>
    );
  }

  const stats = overview.stats;
  const total = stats.total ?? 0;

  if (total === 0 && overview.imports.length === 0) {
    return (
      <Panel title="Start by bringing your library in">
        <EmptyState title="Your library is empty">
          Upload archives or connect Google Drive, Dropbox or S3. Every file is de-duplicated, tagged, scored by the
          Decision Layer and checked by the audit agent.
        </EmptyState>
        <div className="mt-4 flex justify-center">
          <Link href="/agency/import" className={primaryButtonClass}>
            Import your library
          </Link>
        </div>
      </Panel>
    );
  }

  return (
    <div className="space-y-4 md:space-y-6">
      {(stats.queued ?? 0) > 0 && (
        <Notice>
          {compactNumber(stats.queued)} {stats.queued === 1 ? "asset is" : "assets are"} still being analysed. These
          numbers update on their own.
        </Notice>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4">
        <StatTile label="Assets in library" value={compactNumber(total)} note={formatBytes(stats.bytes)} />
        <StatTile
          label="Average readiness"
          value={stats.avg_score != null ? `${stats.avg_score}/100` : "—"}
          note={`${compactNumber(stats.scored)} scored`}
        />
        <StatTile
          label="Scored 80+"
          value={compactNumber(stats.score_80_plus)}
          note={
            account.auto_list_enabled
              ? `Auto-list is on at ${account.auto_list_threshold}+`
              : "Auto-list is off"
          }
        />
        <StatTile label="Listed on marketplace" value={compactNumber(stats.listed)} note={`${compactNumber(stats.listing_blocked)} held for review`} />
        <StatTile label="Usage rights to check" value={compactNumber(stats.rights_flagged)} note="Faces, logos, music, watermarks…" />
        <StatTile label="Need attention" value={compactNumber(stats.health_flagged)} note="Problems the audit agent can't fix" />
        <StatTile label="Repaired automatically" value={compactNumber(stats.health_repaired)} note={`${compactNumber(overview.audit_events_last_7_days)} audit events this week`} />
        <StatTile label="Healthy" value={compactNumber(stats.health_ok)} note={`${compactNumber(stats.health_unchecked)} not audited yet`} />
      </div>

      <div className="grid gap-4 md:grid-cols-[1fr_2fr] md:gap-6">
        <Panel title="By type">
          <dl className="space-y-2">
            {TYPE_ROWS.map((row) => (
              <div key={row.key} className="flex items-center justify-between text-sm">
                <dt className="text-gray-400">{row.label}</dt>
                <dd className="text-white">{(stats[row.key] ?? 0).toLocaleString()}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href="/agency/library" className={secondaryButtonClass}>
              Open library
            </Link>
            <Link href="/agency/audit" className={secondaryButtonClass}>
              Audit report
            </Link>
          </div>
        </Panel>

        <Panel
          title="Recent imports"
          actions={
            <Link href="/agency/import" className={primaryButtonClass}>
              New import
            </Link>
          }
        >
          {overview.imports.length === 0 ? (
            <EmptyState title="No imports yet" />
          ) : (
            <div className="divide-y divide-white/10">
              {overview.imports.map((row) => (
                <ImportProgressRow key={row.id} row={row} />
              ))}
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
