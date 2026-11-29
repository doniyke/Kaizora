// Enterprise reports: the period, the client rollup and the CSV. Pure.
//
// No imports from "@/…" here — the node:test suite loads this file directly.

import { csvCell } from "./activityRules.ts";

export interface ReportRow {
  client_name: string | null;
  campaign_name: string | null;
  files_added: number;
  files_scored: number;
  avg_score: number | null;
  ready: number;
  projects: number;
  results: number;
  studio_credits: number;
  decisions: number;
  decision_credits: number;
  campaigns: number;
  campaign_spend_cents: number;
  deliveries_approved: number;
  avg_turnaround_days: number | null;
  approvals_approved: number;
  avg_approval_hours: number | null;
  client_feedback: number;
}

const COUNTS = [
  "files_added",
  "files_scored",
  "ready",
  "projects",
  "results",
  "studio_credits",
  "decisions",
  "decision_credits",
  "campaigns",
  "campaign_spend_cents",
  "deliveries_approved",
  "approvals_approved",
  "client_feedback",
] as const;

export const MAX_REPORT_DAYS = 366;

/** ?days=30, or ?from=YYYY-MM-DD&to=YYYY-MM-DD (to inclusive). Defaults to the last 30 days; at most a year. */
export function reportPeriod(params: { days?: string | null; from?: string | null; to?: string | null }, now = new Date()): { from: Date; to: Date } | { error: string } {
  const day = /^\d{4}-\d{2}-\d{2}$/;
  if (params.from || params.to) {
    if (!params.from || !params.to || !day.test(params.from) || !day.test(params.to)) return { error: "Choose a start and end date." };
    const from = new Date(`${params.from}T00:00:00Z`);
    const to = new Date(`${params.to}T00:00:00Z`);
    to.setUTCDate(to.getUTCDate() + 1);
    if (!(to > from)) return { error: "The end date has to be after the start." };
    if ((to.getTime() - from.getTime()) / 86_400_000 > MAX_REPORT_DAYS) return { error: "Choose a period of up to a year." };
    return { from, to };
  }
  const days = Math.min(MAX_REPORT_DAYS, Math.max(1, Math.trunc(Number(params.days ?? 30)) || 30));
  return { from: new Date(now.getTime() - days * 86_400_000), to: now };
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function normalizeRows(rows: ReadonlyArray<Record<string, unknown>>): ReportRow[] {
  return rows.map((r) => {
    const out: Record<string, unknown> = { client_name: (r.client_name as string | null) ?? null, campaign_name: (r.campaign_name as string | null) ?? null };
    for (const key of COUNTS) out[key] = num(r[key]);
    out.avg_score = r.avg_score == null ? null : num(r.avg_score);
    out.avg_turnaround_days = r.avg_turnaround_days == null ? null : num(r.avg_turnaround_days);
    out.avg_approval_hours = r.avg_approval_hours == null ? null : num(r.avg_approval_hours);
    return out as unknown as ReportRow;
  });
}

/** Weighted average of a per-row average over a count. */
function weighted(rows: readonly ReportRow[], value: keyof ReportRow, weight: keyof ReportRow): number | null {
  let sum = 0;
  let total = 0;
  for (const row of rows) {
    const v = row[value] as number | null;
    const w = row[weight] as number;
    if (v == null || !w) continue;
    sum += v * w;
    total += w;
  }
  return total ? Math.round((sum / total) * 10) / 10 : null;
}

export function sumRows(rows: readonly ReportRow[], client: string | null, campaign: string | null = null): ReportRow {
  const out: Record<string, unknown> = { client_name: client, campaign_name: campaign };
  for (const key of COUNTS) out[key] = rows.reduce((total, row) => total + (row[key] as number), 0);
  const scored = weighted(rows, "avg_score", "files_scored");
  out.avg_score = scored == null ? null : Math.round(scored);
  out.avg_turnaround_days = weighted(rows, "avg_turnaround_days", "campaigns");
  out.avg_approval_hours = weighted(rows, "avg_approval_hours", "approvals_approved");
  return out as unknown as ReportRow;
}

export interface ClientReport {
  client: string | null;
  totals: ReportRow;
  campaigns: ReportRow[];
}

/** Rows per (client, campaign) rolled up per client, biggest spend first; work with no client last. */
export function byClient(rows: readonly ReportRow[]): ClientReport[] {
  const groups = new Map<string | null, ReportRow[]>();
  for (const row of rows) groups.set(row.client_name, [...(groups.get(row.client_name) ?? []), row]);
  return [...groups.entries()]
    .map(([client, list]) => ({ client, totals: sumRows(list, client), campaigns: list.filter((r) => r.campaign_name !== null) }))
    .sort((a, b) => {
      if (a.client === null) return 1;
      if (b.client === null) return -1;
      const cost = (r: ReportRow) => r.studio_credits + r.decision_credits;
      return b.totals.campaign_spend_cents - a.totals.campaign_spend_cents || cost(b.totals) - cost(a.totals) || a.client.localeCompare(b.client);
    });
}

export function reportCsv(rows: readonly ReportRow[]): string {
  const header = [
    "Client",
    "Campaign",
    "Files added",
    "Files scored",
    "Average score",
    "Ready (80+)",
    "Studio projects",
    "Studio results",
    "Studio credits",
    "Decision Layer runs",
    "Decision Layer credits",
    "Campaigns",
    "Campaign spend (USD)",
    "Deliveries approved",
    "Avg turnaround (days)",
    "Approvals completed",
    "Avg approval time (hours)",
    "Client comments",
  ];
  const lines = rows.map((r) =>
    [
      r.client_name ?? "(no client)",
      r.campaign_name ?? "",
      r.files_added,
      r.files_scored,
      r.avg_score ?? "",
      r.ready,
      r.projects,
      r.results,
      r.studio_credits,
      r.decisions,
      r.decision_credits,
      r.campaigns,
      (r.campaign_spend_cents / 100).toFixed(2),
      r.deliveries_approved,
      r.avg_turnaround_days ?? "",
      r.approvals_approved,
      r.avg_approval_hours ?? "",
      r.client_feedback,
    ]
      .map((v) => csvCell(typeof v === "number" ? String(v) : v))
      .join(","),
  );
  return [header.map(csvCell).join(","), ...lines].join("\r\n");
}
