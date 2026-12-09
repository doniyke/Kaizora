"use client";

// User journeys (Charles 2026-12-09: "What pages the users visit, how long they are there, what actions they take,
// where they go first, where they go next. average time users spend on each page… This will help us fine tune our
// sales funnel for individual creators and businesses alike."). The counting is lib/analytics/journeyRules.ts;
// the rows come from our own tracker (app/components/JourneyTracker.tsx), no third party.

import { useEffect, useState, type ReactNode } from "react";
import { ArrowRight, Footprints, Loader2, MousePointerClick, RefreshCw, Route } from "lucide-react";
import { supabase } from "@/lib/supabaseClient";
import { duration, type Audience, type JourneyReport } from "@/lib/analytics/journeyRules";

type Report = JourneyReport & { days: number; capped: boolean };

const card = "rounded-2xl border border-white/[0.06] bg-[#121214] p-5";
const PERIODS: Array<{ days: number; label: string }> = [
  { days: 1, label: "Last 24 hours" },
  { days: 7, label: "Last 7 days" },
  { days: 30, label: "Last 30 days" },
  { days: 90, label: "Last 90 days" },
];
const AUDIENCES: Array<{ key: Audience; label: string; hint: string }> = [
  { key: "all", label: "Everyone", hint: "Every visit" },
  { key: "visitors", label: "Visitors", hint: "Never signed in during the visit" },
  { key: "creators", label: "Creators", hint: "Signed in, no business workspace" },
  { key: "businesses", label: "Businesses", hint: "An agency or Enterprise workspace, or its team" },
];

const pct = (n: number, of: number) => (of > 0 ? `${Math.round((n / of) * 100)}%` : "—");
const fmt = (n: number) => n.toLocaleString("en-US");

async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  return data.session ? { Authorization: `Bearer ${data.session.access_token}` } : {};
}

function Section({ title, hint, icon, children, wide }: { title: string; hint: string; icon?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <section className={`min-w-0 ${card} ${wide ? "lg:col-span-2" : ""}`}>
      <div className="mb-4 flex items-start gap-2">
        {icon && <span className="mt-0.5 text-gray-400">{icon}</span>}
        <div>
          <h2 className="text-sm font-semibold text-white">{title}</h2>
          <p className="text-xs text-gray-500">{hint}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-xs text-gray-500">{children}</p>;
}

/** A plain table: the first column left, the rest right-aligned numbers. */
function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  if (rows.length === 0) return <Empty>Nothing in this period yet.</Empty>;
  return (
    <div className="-mx-2 overflow-x-auto">
      <table className="w-full min-w-[420px] text-left text-xs">
        <thead>
          <tr className="text-gray-500">
            {head.map((h, i) => (
              <th key={h} className={`px-2 pb-2 font-medium ${i > 0 ? "text-right" : ""}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((cells, r) => (
            <tr key={r} className="border-t border-white/[0.04]">
              {cells.map((cell, i) => (
                <td key={i} className={`px-2 py-2 ${i > 0 ? "text-right tabular-nums text-gray-300" : "max-w-[280px] truncate font-mono text-gray-200"}`}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Funnel({ title, steps }: { title: string; steps: Array<{ label: string; reached: number }> }) {
  const top = steps[0]?.reached ?? 0;
  return (
    <div>
      <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-gray-400">{title}</h3>
      <ol className="space-y-2.5">
        {steps.map((step, i) => {
          const width = top > 0 ? Math.max(2, Math.round((step.reached / top) * 100)) : 0;
          const fromPrev = i > 0 ? pct(step.reached, steps[i - 1].reached) : null;
          return (
            <li key={step.label}>
              <div className="mb-1 flex items-baseline justify-between gap-3 text-xs">
                <span className="text-gray-200">
                  {i + 1}. {step.label}
                </span>
                <span className="tabular-nums text-gray-400">
                  {fmt(step.reached)}
                  {fromPrev && <span className="ml-2 text-gray-500">{fromPrev} of step {i}</span>}
                </span>
              </div>
              <div className="h-2 rounded-full bg-white/[0.04]">
                <div className="h-2 rounded-full bg-rose-500/70" style={{ width: `${width}%` }} />
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export default function JourneysPage() {
  const [days, setDays] = useState(7);
  const [audience, setAudience] = useState<Audience>("all");
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/admin/journeys?days=${days}&audience=${audience}`, { headers: await authHeaders(), cache: "no-store" });
        const body = await res.json().catch(() => ({}));
        if (!live) return;
        if (!res.ok) throw new Error(body.error || "Couldn't load the journeys.");
        setReport(body as Report);
      } catch (err) {
        if (live) setError((err as Error).message);
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [days, audience, reload]);

  const t = report?.totals;
  const tiles: Array<[string, string, string]> = t
    ? [
        ["People", fmt(t.visitors), "Different browsers"],
        ["Visits", fmt(t.sessions), "A visit ends after 30 minutes idle"],
        ["Signed in", fmt(t.signed_in), "Accounts seen"],
        ["Pages opened", fmt(t.views), `${t.pages_per_session} a visit`],
        ["Time a visit", duration(t.avg_session_ms), "On screen, on average"],
      ]
    : [];

  return (
    <div className="mx-auto max-w-6xl space-y-5 px-1 pb-16">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-white">User journeys</h1>
          <p className="mt-1 max-w-2xl text-sm text-gray-400">
            Where people land, where they go next, how long each page holds them, what they click, and how far they get down the creator and business funnels.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Period"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="rounded-lg border border-white/10 bg-[#0d0d0f] px-3 py-2 text-sm text-white focus:border-white/30 focus:outline-none"
          >
            {PERIODS.map((p) => (
              <option key={p.days} value={p.days}>
                {p.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setReload((n) => n + 1)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-sm text-gray-200 hover:border-white/30"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
        </div>
      </header>

      <div role="tablist" aria-label="Who" className="flex flex-wrap gap-2">
        {AUDIENCES.map((a) => (
          <button
            key={a.key}
            type="button"
            role="tab"
            aria-selected={audience === a.key}
            title={a.hint}
            onClick={() => setAudience(a.key)}
            className={`rounded-full border px-3.5 py-1.5 text-xs transition ${
              audience === a.key ? "border-white/30 bg-white/10 text-white" : "border-white/10 text-gray-400 hover:text-white"
            }`}
          >
            {a.label}
          </button>
        ))}
      </div>

      {error && <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">{error}</div>}

      {!report && loading && (
        <div className="flex items-center justify-center py-24 text-gray-500">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      )}

      {report && (
        <>
          {report.capped && (
            <p className="rounded-xl border border-amber-400/20 bg-amber-400/[0.06] px-4 py-2.5 text-xs text-amber-100">
              This period has more rows than one report reads; the numbers cover the most recent part of it. Pick a shorter period for the full picture.
            </p>
          )}

          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {tiles.map(([label, value, hint]) => (
              <div key={label} className={card}>
                <p className="text-xs text-gray-500">{label}</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums text-white">{value}</p>
                <p className="mt-1 text-[11px] text-gray-500">{hint}</p>
              </div>
            ))}
          </div>

          {t && t.views === 0 ? (
            <div className={card}>
              <Empty>
                No visits recorded in this period{audience !== "all" ? " for this group" : ""}. Visits are recorded from the moment the journeys
                migration runs and this release is live.
              </Empty>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <Section title="Funnels" hint="People who reached each step, in order, in this period." icon={<Footprints className="h-4 w-4" />} wide>
                <div className="grid grid-cols-1 gap-8 md:grid-cols-2">
                  <Funnel title="Creators" steps={report.funnels.creators} />
                  <Funnel title="Businesses" steps={report.funnels.businesses} />
                </div>
              </Section>

              <Section title="Where they start" hint="The first page of a visit. Left at once: the visit had only that page.">
                <Table head={["Page", "Visits", "Left at once"]} rows={report.landing.map((r) => [r.path, fmt(r.sessions), `${Math.round(r.bounce_rate * 100)}%`])} />
              </Section>

              <Section title="Where they go next" hint="From one page to the next, within a visit." icon={<Route className="h-4 w-4" />}>
                <Table
                  head={["From → to", "Times"]}
                  rows={report.next.map((r) => [
                    <span key="p" className="inline-flex items-center gap-1.5">
                      {r.from} <ArrowRight className="h-3 w-3 text-gray-500" /> {r.to}
                    </span>,
                    fmt(r.count),
                  ])}
                />
              </Section>

              <Section title="Pages" hint="Time on page is time on screen (a tab in the background doesn't count), up to 30 minutes." wide>
                <Table
                  head={["Page", "Opened", "People", "Avg. time", "Last page of a visit"]}
                  rows={report.pages.map((r) => [r.path, fmt(r.views), fmt(r.visitors), duration(r.avg_active_ms), fmt(r.exits)])}
                />
              </Section>

              <Section title="What they do" hint="Buttons and links by their label, and the funnel steps. Never what anyone types." icon={<MousePointerClick className="h-4 w-4" />} wide>
                <Table
                  head={["Page", "Action", "Times"]}
                  rows={report.actions.map((r) => [r.path, r.name === "click" ? r.label ?? "(no label)" : `${r.name.replace(/_/g, " ")}${r.label ? ` · ${r.label}` : ""}`, fmt(r.count)])}
                />
              </Section>

              <Section title="Where they come from" hint="The site before KAIZORA, for the first page of a visit.">
                <Table head={["Source", "Visits"]} rows={report.sources.map((r) => [r.source, fmt(r.sessions)])} />
              </Section>

              <Section title="Devices" hint="By the first page of a visit.">
                <Table head={["Device", "Visits"]} rows={report.devices.map((r) => [r.device, fmt(r.sessions)])} />
              </Section>

              <Section title="Recent visits" hint="The 20 latest, page by page, with the time on each." wide>
                {report.journeys.length === 0 ? (
                  <Empty>Nothing in this period yet.</Empty>
                ) : (
                  <ul className="space-y-3">
                    {report.journeys.map((j) => (
                      <li key={j.session_id} className="rounded-xl border border-white/[0.04] bg-white/[0.02] px-3 py-2.5">
                        <p className="mb-1.5 text-[11px] text-gray-500">
                          {new Date(j.started_at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })} · {j.audience.replace(/s$/, "")}
                        </p>
                        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 font-mono text-xs text-gray-200">
                          {j.steps.map((s, i) => (
                            <span key={i} className="inline-flex items-center gap-1.5">
                              {i > 0 && <ArrowRight className="h-3 w-3 text-gray-600" />}
                              {s.path}
                              <span className="text-gray-500">{duration(s.active_ms)}</span>
                            </span>
                          ))}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            </div>
          )}
        </>
      )}
    </div>
  );
}
