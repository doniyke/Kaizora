"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { Download } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { accessToken, agencyFetch } from "@/lib/agency/client";
import { workspaceHeaders } from "@/lib/enterprise/workspaceClient";
import type { ClientReport, ReportRow } from "@/lib/enterprise/reportRules";
import { compactNumber, EmptyState, inputClass, Notice, Panel, secondaryButtonClass, StatTile } from "../ui";

interface Report {
  period: { from: string; to: string };
  totals: ReportRow;
  clients: ClientReport[];
  credits: { spent: number; not_tied_to_a_client: number };
}

const PERIODS: Array<[string, string]> = [
  ["7", "Last 7 days"],
  ["30", "Last 30 days"],
  ["90", "Last 90 days"],
  ["365", "Last 12 months"],
  ["custom", "Choose dates"],
];

const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);
const dash = (value: number | null | undefined, suffix = "") => (value == null ? "—" : `${value}${suffix}`);

function Row({ row, label, sub, onClick, expanded }: { row: ReportRow; label: string; sub?: boolean; onClick?: () => void; expanded?: boolean }) {
  return (
    <tr
      className={`${sub ? "text-gray-300" : "text-white"} ${onClick ? "cursor-pointer hover:bg-white/[0.02]" : ""}`}
      onClick={onClick}
      aria-expanded={onClick ? expanded : undefined}
    >
      <td className={`py-2 pr-4 ${sub ? "pl-5 text-[12px]" : "font-medium"}`}>{label}</td>
      <td className="py-2 pr-4 text-right tabular-nums">{row.files_added.toLocaleString("en-US")}</td>
      <td className="py-2 pr-4 text-right tabular-nums">{dash(row.avg_score)}</td>
      <td className="py-2 pr-4 text-right tabular-nums">{row.results.toLocaleString("en-US")}</td>
      <td className="py-2 pr-4 text-right tabular-nums">{(row.studio_credits + row.decision_credits).toLocaleString("en-US")}</td>
      <td className="py-2 pr-4 text-right tabular-nums">{row.campaign_spend_cents ? usd(row.campaign_spend_cents) : "—"}</td>
      <td className="py-2 pr-4 text-right tabular-nums">{row.deliveries_approved}</td>
      <td className="py-2 pr-4 text-right tabular-nums">{dash(row.avg_turnaround_days, " d")}</td>
      <td className="py-2 text-right tabular-nums">
        {row.approvals_approved}
        {row.avg_approval_hours != null ? <span className="text-gray-400"> · {row.avg_approval_hours} h</span> : null}
      </td>
    </tr>
  );
}

export default function ReportsPage() {
  const [period, setPeriod] = useState("30");
  const [range, setRange] = useState({ from: "", to: "" });
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());

  const query = useMemo(() => {
    if (period === "custom") return range.from && range.to ? `from=${range.from}&to=${range.to}` : null;
    return `days=${period}`;
  }, [period, range]);

  useEffect(() => {
    if (!query) return;
    let cancelled = false;
    agencyFetch<Report>(`/api/agency/reports?${query}`)
      .then((data) => {
        if (cancelled) return;
        setReport(data);
        setError(null);
      })
      .catch((err: Error) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [query]);

  const exportCsv = async () => {
    if (!query) return;
    const token = await accessToken();
    const response = await fetch(`/api/agency/reports?${query}&format=csv`, { headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...workspaceHeaders() } });
    if (!response.ok) return setError("The export didn't work. Try again.");
    const url = URL.createObjectURL(await response.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = `kaizora-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const t = report?.totals;
  return (
    <div className="space-y-4 md:space-y-6">
      <Panel
        title="Reports"
        description="What each client and campaign produced and cost: library files and scores, Studio results and credits, Decision Layer runs, Campaigns spend and deliveries, and how long approvals took."
        actions={
          <>
            <select value={period} onChange={(e) => setPeriod(e.target.value)} className={`${inputClass} w-44`} aria-label="Period">
              {PERIODS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <button type="button" onClick={exportCsv} disabled={!report} className={secondaryButtonClass}>
              <Download className="h-4 w-4" aria-hidden /> Export CSV
            </button>
          </>
        }
      >
        {period === "custom" && (
          <div className="mb-4 flex flex-wrap gap-2">
            <input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} className={`${inputClass} w-44`} aria-label="From" />
            <input type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} className={`${inputClass} w-44`} aria-label="To" />
          </div>
        )}
        {error && <Notice tone="error">{error}</Notice>}
        {!report && !error && query && <Skeleton className="h-40 w-full bg-white/10" />}
        {t && report && (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4">
            <StatTile label="Credits spent" value={compactNumber(report.credits.spent)} note={`${compactNumber(t.studio_credits)} Studio results · ${compactNumber(t.decision_credits)} Decision Layer`} />
            <StatTile label="Campaigns spend" value={usd(t.campaign_spend_cents)} note={`${t.deliveries_approved} deliveries approved`} />
            <StatTile label="Output" value={compactNumber(t.results + t.files_added)} note={`${compactNumber(t.results)} Studio results · ${compactNumber(t.files_added)} files added`} />
            <StatTile label="Approvals" value={t.approvals_approved} note={t.avg_approval_hours != null ? `${t.avg_approval_hours} h on average` : "none completed"} />
          </div>
        )}
      </Panel>

      {report && (
        <Panel title="By client and campaign" description="Click a client for its campaigns. Credits are Studio generations and Decision Layer runs filed under the client.">
          {report.clients.length === 0 ? (
            <EmptyState title="Nothing in this period" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-[13px]">
                <thead>
                  <tr className="border-b border-white/[0.06] text-right text-[12px] uppercase tracking-wider text-gray-400">
                    <th className="py-2 pr-4 text-left font-normal">Client</th>
                    <th className="py-2 pr-4 font-normal">Files added</th>
                    <th className="py-2 pr-4 font-normal">Avg score</th>
                    <th className="py-2 pr-4 font-normal">Studio results</th>
                    <th className="py-2 pr-4 font-normal">Credits</th>
                    <th className="py-2 pr-4 font-normal">Campaigns spend</th>
                    <th className="py-2 pr-4 font-normal">Deliveries</th>
                    <th className="py-2 pr-4 font-normal">Turnaround</th>
                    <th className="py-2 font-normal">Approvals</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {report.clients.map((c) => {
                    const key = c.client ?? "__none__";
                    const expanded = open.has(key);
                    const toggle = () =>
                      setOpen((current) => {
                        const next = new Set(current);
                        if (next.has(key)) next.delete(key);
                        else next.add(key);
                        return next;
                      });
                    return (
                      <Fragment key={key}>
                        <Row
                          row={c.totals}
                          label={`${c.campaigns.length ? (expanded ? "▾ " : "▸ ") : ""}${c.client ?? "Not filed under a client"}`}
                          onClick={c.campaigns.length ? toggle : undefined}
                          expanded={expanded}
                        />
                        {expanded && c.campaigns.map((row) => <Row key={`${key}:${row.campaign_name}`} row={row} label={row.campaign_name ?? ""} sub />)}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {report.credits.not_tied_to_a_client > 0 && (
            <p className="mt-3 text-[12px] text-gray-400">
              {report.credits.not_tied_to_a_client.toLocaleString("en-US")} more credits went to the Studio agent, Enhance and Studio tools, which are charged to the account rather than a project.
            </p>
          )}
        </Panel>
      )}
    </div>
  );
}
