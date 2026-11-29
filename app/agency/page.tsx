"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { KeyRound, Link2, Lock, ShieldCheck, Sparkles } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { agencyFetch } from "@/lib/agency/client";
import { formatBytes } from "@/lib/agency/media";
import { MODEL_PROVIDER_LABELS } from "@/lib/enterprise/securityRules";
import { AgentCard, StalledNotice, useAgents } from "./agents/useAgents";
import { useAgency, type AgencyAccountView } from "./context";
import { importIsActive, ImportProgressRow, type ImportRow } from "./ImportProgress";
import { compactNumber, EmptyState, Notice, Panel, primaryButtonClass, relativeTime, ScoreBadge, secondaryButtonClass, StatTile } from "./ui";
import { ClientMark, type ClientCard } from "./clients/shared";

interface Overview {
  stats: Record<string, number>;
  imports: ImportRow[];
  audit_events_last_7_days: number;
  collections: number;
  api_keys: number;
  clients?: number;
  security?: {
    api_keys: { live: number; client_limited: number; never_used: number; last_used_at: string | null };
    links: { live: number; with_password: number; with_expiry: number; downloads: number };
    model: { provider: string; model: string } | null;
  };
}

function SecurityItem({ icon, title, value, note, href, cta }: { icon: ReactNode; title: string; value: string; note: string; href: string; cta: string }) {
  return (
    <div className="flex flex-col rounded-xl border border-white/[0.06] bg-[#0d0d0f] p-4">
      <p className="flex items-center gap-2 text-[12px] uppercase tracking-wider text-gray-400">
        <span className="text-gray-300" aria-hidden>
          {icon}
        </span>
        {title}
      </p>
      <p className="mt-2 text-[15px] font-semibold text-white">{value}</p>
      <p className="mt-1 flex-1 text-[12px] text-gray-400">{note}</p>
      <Link href={href} className="mt-3 text-[12px] text-gray-300 underline-offset-2 hover:text-white hover:underline">
        {cta}
      </Link>
    </div>
  );
}

/**
 * Security first on the Enterprise overview (Charles 2026-11-27: "Security should be right at the top"): what
 * leaves the account, who can reach it, and which AI model reads the files. Facts from the account's own settings.
 */
function SecurityPanel({ overview, account }: { overview: Overview; account: AgencyAccountView }) {
  const security = overview.security;
  if (!security) return null;
  const { api_keys: keys, links, model } = security;
  return (
    <Panel
      title={
        <span className="inline-flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-emerald-300" aria-hidden /> Security and access
        </span>
      }
      description="Files are kept in private storage, and every file opens through a signed link that expires. Nothing is listed on the marketplace unless you choose to."
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SecurityItem
          icon={<Lock className="h-3.5 w-3.5" />}
          title="Marketplace"
          value={account.vault_mode ? "Private Vault on" : account.auto_list_enabled ? `Auto-list at ${account.auto_list_threshold}+` : "Nothing listed automatically"}
          note={
            account.vault_mode
              ? "Nothing on this account is ever listed, by an agent or by hand."
              : `${compactNumber(overview.stats.listed)} listed · ${compactNumber(overview.stats.private)} private. Files with rights flags are never listed automatically.`
          }
          href="/agency/settings#vault"
          cta="Listing settings"
        />
        <SecurityItem
          icon={<KeyRound className="h-3.5 w-3.5" />}
          title="API keys"
          value={keys.live === 0 ? "No keys" : `${keys.live} live ${keys.live === 1 ? "key" : "keys"}`}
          note={
            keys.live === 0
              ? "No agent can reach this account over MCP or the command line."
              : `${keys.client_limited} limited to clients${keys.never_used ? ` · ${keys.never_used} never used` : ""}${keys.last_used_at ? ` · last used ${relativeTime(keys.last_used_at)}` : ""}.`
          }
          href="/connections#api"
          cta="Review keys"
        />
        <SecurityItem
          icon={<Link2 className="h-3.5 w-3.5" />}
          title="Client links"
          value={links.live === 0 ? "No live links" : `${links.live} live ${links.live === 1 ? "link" : "links"}`}
          note={
            links.live === 0
              ? "Nothing is shared outside the account."
              : `${links.with_password} with a password · ${links.with_expiry} expire · downloads on ${links.downloads}. Every view is logged.`
          }
          href="/agency/collections"
          cta="Review links"
        />
        <SecurityItem
          icon={<Sparkles className="h-3.5 w-3.5" />}
          title="AI model"
          value={model ? `Your ${MODEL_PROVIDER_LABELS[model.provider] ?? model.provider} model` : "Google Gemini (default)"}
          note={
            model
              ? `${model.model} tags, checks and scores the library on your own key and provider agreement.`
              : "Connect your own OpenAI, Anthropic, Azure OpenAI or Gemini key to keep analysis on your provider."
          }
          href="/connections#model"
          cta={model ? "Model settings" : "Use your own model"}
        />
      </div>
    </Panel>
  );
}

/** The busiest clients, each a way into its workspace. */
function ClientsPanel() {
  const [clients, setClients] = useState<ClientCard[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    agencyFetch<{ clients: ClientCard[] }>("/api/agency/clients")
      .then((data) => !cancelled && setClients(data.clients))
      .catch(() => !cancelled && setClients([]));
    return () => {
      cancelled = true;
    };
  }, []);
  if (!clients) return <Skeleton className="h-40 w-full bg-white/10" />;
  return (
    <Panel
      title="Clients and brands"
      description="Each client's files, Studio projects, Campaigns, Decision Layer runs and client links."
      actions={
        <Link href="/agency/clients" className={secondaryButtonClass}>
          {clients.length > 6 ? `All ${clients.length} clients` : "Open clients"}
        </Link>
      }
    >
      {clients.length === 0 ? (
        <EmptyState title="No clients yet">
          Name a client when you import, or{" "}
          <Link href="/agency/clients" className="text-white underline underline-offset-2">
            add one
          </Link>
          , and its work comes together in one workspace.
        </EmptyState>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {clients.slice(0, 6).map((client) => (
            <Link
              key={client.id}
              href={`/agency/clients/${client.id}`}
              className="flex items-center gap-3 rounded-xl border border-white/[0.06] bg-[#0d0d0f] p-3 transition-colors hover:border-white/20"
            >
              <ClientMark name={client.name} logoUrl={client.logo_url} color={client.colors[0]} size={40} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium text-white">{client.name}</span>
                <span className="block truncate text-[12px] text-gray-400">
                  {client.files.toLocaleString("en-US")} files · {client.projects} Studio · {client.campaigns} campaigns
                </span>
              </span>
              <ScoreBadge score={client.avg_score} />
            </Link>
          ))}
        </div>
      )}
    </Panel>
  );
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
      done: (overview.clients ?? 0) > 0,
      title: "Set up your clients",
      text: "Give each client a workspace and a brand kit (logo, colors, fonts, guidelines) the agents follow.",
      href: "/agency/clients",
      cta: "Open clients",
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
      href: "/connections#api",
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

/**
 * The workspace's front page. Someone limited to some clients can't open the account-wide overview, so
 * their workspace opens on their clients instead.
 */
export default function AgencyOverviewPage() {
  const { actor } = useAgency();
  const router = useRouter();
  const limited = Boolean(actor.client_names);
  useEffect(() => {
    if (limited) router.replace("/agency/clients");
  }, [limited, router]);
  return limited ? <Skeleton className="h-64 w-full bg-white/10" /> : <WorkspaceOverview />;
}

function WorkspaceOverview() {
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
        <SecurityPanel overview={overview} account={account} />
        <Panel title="Welcome to your Enterprise workspace">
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
      <SecurityPanel overview={overview} account={account} />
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

      <ClientsPanel />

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
