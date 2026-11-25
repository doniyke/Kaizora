"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { agencyFetch } from "@/lib/agency/client";
import { formatBytes } from "@/lib/agency/media";
import { AgentCard, StalledNotice, useAgents } from "./agents/useAgents";
import { useAgency, type AgencyAccountView } from "./context";
import { importIsActive, ImportProgressRow, type ImportRow } from "./ImportProgress";
import { compactNumber, EmptyState, Notice, Panel, primaryButtonClass, secondaryButtonClass, StatTile } from "./ui";

interface Overview {
  stats: Record<string, number>;
  imports: ImportRow[];
  audit_events_last_7_days: number;
  collections: number;
  api_keys: number;
}

const CHECKLIST_KEY = "kaizora.agency.checklist.dismissed";

function readDismissed(): boolean {
  try {
    return window.localStorage.getItem(CHECKLIST_KEY) === "1";
  } catch {
    return false;
  }
}

/** The first few things a new agency does, ticked off from real data. */
function GettingStarted({ overview, account }: { overview: Overview; account: AgencyAccountView }) {
  const [dismissed, setDismissed] = useState(() => (typeof window === "undefined" ? false : readDismissed()));
  const stats = overview.stats;
  const steps = [
    {
      done: (stats.total ?? 0) > 0 || overview.imports.length > 0,
      title: "Import your library",
      text: "Upload folders or zip archives, or connect Google Drive, Dropbox or S3.",
      href: "/agency/import",
      cta: "Import files",
    },
    {
      done: (stats.scored ?? 0) > 0,
      title: "Let the agents analyze it",
      text: "Each file is tagged, checked for usage-rights risks, scored out of 100 and audited.",
      href: "/agency/agents",
      cta: "Watch the agents",
    },
    {
      done: account.auto_list_enabled || account.vault_mode,
      title: "Choose what goes public",
      text: "Turn on auto-list for files that score high enough, or Private Vault to keep everything off the marketplace.",
      href: "/agency/settings",
      cta: "Open settings",
    },
    {
      done: overview.collections > 0,
      title: "Share files with a client",
      text: "Put files in a collection and send a private link. No marketplace, no client account needed.",
      href: "/agency/collections",
      cta: "Create a client link",
    },
    {
      done: overview.api_keys > 0,
      title: "Connect your own agents (optional)",
      text: "Give Claude, ChatGPT or your in-house agents access to the library and Remix Studio over MCP or the command line.",
      href: "/agency/connections#api",
      cta: "Create an API key",
    },
  ];
  const remaining = steps.filter((step) => !step.done).length;
  if (dismissed || remaining === 0) return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(CHECKLIST_KEY, "1");
    } catch {
      // Private mode: it just comes back next visit.
    }
  };

  return (
    <Panel
      title="Getting started"
      description={`${steps.length - remaining} of ${steps.length} done`}
      actions={
        <button type="button" onClick={dismiss} className="text-xs text-gray-500 hover:text-white">
          Hide
        </button>
      }
    >
      <ol className="space-y-3">
        {steps.map((step, index) => (
          <li key={step.title} className="flex flex-wrap items-start gap-3">
            <span
              className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs ${
                step.done ? "border-emerald-400/60 bg-emerald-400/15 text-emerald-200" : "border-white/15 text-gray-400"
              }`}
              aria-hidden
            >
              {step.done ? "✓" : index + 1}
            </span>
            <div className="min-w-0 flex-1">
              <p className={`text-sm ${step.done ? "text-gray-400 line-through decoration-white/20" : "text-white"}`}>
                {step.title}
                {step.done && <span className="sr-only"> (done)</span>}
              </p>
              {!step.done && <p className="mt-0.5 text-xs text-gray-500">{step.text}</p>}
            </div>
            {!step.done && (
              <Link href={step.href} className={`${secondaryButtonClass} px-3 py-1 text-xs`}>
                {step.cta}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </Panel>
  );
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
  const agents = useAgents();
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
      <div className="space-y-4 md:space-y-6">
        <Panel title="Welcome to your Agency Library">
          <EmptyState title="Your library is empty">
            Upload archives or connect Google Drive, Dropbox or S3. Every file is de-duplicated, tagged, scored by the
            Decision Layer and checked by the audit agent. Nothing goes on the marketplace unless you say so.
          </EmptyState>
          <div className="mt-4 flex justify-center">
            <Link href="/agency/import" className={primaryButtonClass}>
              Import your library
            </Link>
          </div>
        </Panel>
        <GettingStarted overview={overview} account={account} />
      </div>
    );
  }

  return (
    <div className="space-y-4 md:space-y-6">
      {agents.data && <StalledNotice overview={agents.data} onWoken={agents.refresh} />}
      <GettingStarted overview={overview} account={account} />
      {(stats.queued ?? 0) > 0 && (
        <Notice>
          {compactNumber(stats.queued)} {stats.queued === 1 ? "asset is" : "assets are"} still being analyzed. These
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
            account.vault_mode
              ? "Private Vault: nothing is listed"
              : account.auto_list_enabled
                ? `Auto-list is on at ${account.auto_list_threshold}+`
                : "Auto-list is off"
          }
        />
        {account.vault_mode ? (
          <StatTile label="Private files" value={compactNumber(total)} note="Private Vault is on" />
        ) : (
          <StatTile
            label="Listed on marketplace"
            value={compactNumber(stats.listed)}
            note={`${compactNumber(stats.listing_blocked)} held for review · ${compactNumber(stats.private)} private`}
          />
        )}
        <StatTile label="Usage rights to check" value={compactNumber(stats.rights_flagged)} note="Faces, logos, music, watermarks…" />
        <StatTile label="Need attention" value={compactNumber(stats.health_flagged)} note="Problems the audit agent can't fix" />
        <StatTile label="Repaired automatically" value={compactNumber(stats.health_repaired)} note={`${compactNumber(overview.audit_events_last_7_days)} audit events this week`} />
        <StatTile label="Healthy" value={compactNumber(stats.health_ok)} note={`${compactNumber(stats.health_unchecked)} not audited yet`} />
      </div>

      {agents.data && (
        <Panel
          title="Agents"
          actions={
            <Link href="/agency/agents" className={secondaryButtonClass}>
              See activity
            </Link>
          }
        >
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {agents.data.agents.map((agent) => (
              <AgentCard key={agent.key} agent={agent} compact />
            ))}
          </div>
        </Panel>
      )}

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
