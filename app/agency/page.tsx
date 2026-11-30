"use client";

// The Enterprise overview (Charles 2026-11-30: "Enterprise will be focused on campaigns and bulk content
// management not the marketplace"; "The overview doesn't refer to campaign management"). Security stays at
// the top as one line, then campaigns, clients and the content library.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { CalendarClock, ClipboardCheck, KeyRound, Link2, Megaphone, ShieldCheck, Users } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { agencyFetch } from "@/lib/agency/client";
import { formatBytes } from "@/lib/agency/media";
import { AgentCard, StalledNotice, useAgents } from "./agents/useAgents";
import { useAgency, type AgencyAccountView } from "./context";
import { importIsActive, ImportProgressRow, type ImportRow } from "./ImportProgress";
import { compactNumber, EmptyState, Notice, Panel, primaryButtonClass, ScoreBadge, secondaryButtonClass, StatTile } from "./ui";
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
  };
}

interface CampaignRow {
  id: string;
  name: string;
  brand: string | null;
  status: string;
  status_label: string;
  due_date: string | null;
  deliverables: { total: number; approved: number; review: number };
  created_at: string;
}

interface ApprovalRow {
  id: string;
  title: string;
  client_name: string | null;
  waiting_for_me: boolean;
  status: string;
}

const CLOSED = new Set(["completed", "cancelled"]);
const CHECKLIST_KEY = "kaizora.enterprise.checklist.dismissed";

function dueLabel(date: string | null, now: number): string | null {
  if (!date) return null;
  const days = Math.ceil((new Date(`${date}T23:59:59`).getTime() - now) / 86_400_000);
  if (days < 0) return "overdue";
  if (days === 0) return "due today";
  if (days === 1) return "due tomorrow";
  return `due in ${days} days`;
}

/** Security, at the top, in one line: each item opens where it's managed. */
function SecurityStrip({ overview, account, team }: { overview: Overview; account: AgencyAccountView; team: number | null }) {
  const s = overview.security;
  const items: Array<{ icon: ReactNode; text: string; href: string }> = [
    { icon: <ShieldCheck className="h-3.5 w-3.5" />, text: account.require_mfa ? "Two-step sign-in required" : "Two-step sign-in optional", href: "/agency/security#two-step" },
    { icon: <Users className="h-3.5 w-3.5" />, text: team === null ? "Team" : `${team} ${team === 1 ? "teammate" : "teammates"}`, href: "/agency/team" },
    { icon: <KeyRound className="h-3.5 w-3.5" />, text: s ? `${s.api_keys.live} API ${s.api_keys.live === 1 ? "key" : "keys"}` : "API keys", href: "/connections#api" },
    { icon: <Link2 className="h-3.5 w-3.5" />, text: s ? `${s.links.live} client ${s.links.live === 1 ? "link" : "links"} live` : "Client links", href: "/agency/collections" },
  ];
  return (
    <section aria-label="Security" className="flex flex-wrap items-center gap-2 rounded-2xl border border-white/[0.06] bg-[#121214] px-4 py-3">
      <Link href="/agency/security" className="mr-1 inline-flex items-center gap-1.5 text-[13px] font-semibold text-emerald-300 hover:text-emerald-200">
        <ShieldCheck className="h-4 w-4" aria-hidden /> Private workspace
      </Link>
      {items.map((item) => (
        <Link
          key={item.text}
          href={item.href}
          className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] px-3 py-1 text-[12px] text-gray-300 transition-colors hover:border-white/20 hover:text-white"
        >
          <span className="text-gray-400" aria-hidden>
            {item.icon}
          </span>
          {item.text}
        </Link>
      ))}
    </section>
  );
}

/** Campaign management: what's running, what's waiting on you, what's due. */
function CampaignsPanel() {
  const [campaigns, setCampaigns] = useState<CampaignRow[] | null>(null);
  // When the campaigns were loaded: due dates are counted from then.
  const [now, setNow] = useState(0);
  const [approvals, setApprovals] = useState<ApprovalRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    agencyFetch<{ campaigns: CampaignRow[] }>("/api/campaigns")
      .then((data) => {
        if (cancelled) return;
        setNow(Date.now());
        setCampaigns(data.campaigns);
      })
      .catch((err: Error) => {
        if (cancelled) return;
        setCampaigns([]);
        setError(err.message);
      });
    agencyFetch<{ approvals: ApprovalRow[] }>("/api/agency/approvals")
      .then((data) => !cancelled && setApprovals(data.approvals))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const running = (campaigns ?? []).filter((c) => !CLOSED.has(c.status));
  const toReview = running.reduce((sum, c) => sum + c.deliverables.review, 0);
  const myApprovals = approvals.filter((a) => a.waiting_for_me).length;
  const dueSoon = running.filter((c) => {
    if (!c.due_date) return false;
    const days = (new Date(`${c.due_date}T23:59:59`).getTime() - now) / 86_400_000;
    return days <= 7;
  }).length;

  return (
    <Panel
      title={
        <span className="inline-flex items-center gap-2">
          <Megaphone className="h-4 w-4 text-gray-300" aria-hidden /> Campaigns
        </span>
      }
      description="Briefs, creators, deliveries, approvals and posting for every client."
      actions={
        <>
          <Link href="/campaigns" className={secondaryButtonClass}>
            All campaigns
          </Link>
          <Link href="/campaigns/new" className={primaryButtonClass}>
            New campaign
          </Link>
        </>
      }
    >
      {!campaigns ? (
        <Skeleton className="h-40 w-full bg-white/10" />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatTile label="Running" value={running.length} note={`${(campaigns ?? []).length - running.length} finished`} />
            <StatTile label="Pieces to review" value={toReview} note="Delivered and waiting for you" />
            <Link href="/agency/approvals" className="block">
              <StatTile label="Approvals for you" value={myApprovals} note={`${approvals.filter((a) => a.status === "in_review").length} in review in all`} />
            </Link>
            <StatTile label="Due in 7 days" value={dueSoon} note="Running campaigns" />
          </div>
          {error && (
            <div className="mt-3">
              <Notice tone="error">{error}</Notice>
            </div>
          )}
          {running.length === 0 ? (
            <div className="mt-4">
              <EmptyState title="No campaigns running">
                Start one for a client: the brief agent writes it in the client&apos;s voice, matches creators (or your own team), and
                approved pieces land in that client&apos;s library.
              </EmptyState>
            </div>
          ) : (
            <ul className="mt-4 divide-y divide-white/[0.06]">
              {running.slice(0, 8).map((c) => {
                const due = dueLabel(c.due_date, now);
                return (
                  <li key={c.id}>
                    <Link href={`/campaigns/${c.id}`} className="flex flex-wrap items-center gap-3 py-3 hover:text-white">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px] text-white">{c.name}</span>
                        <span className="block text-[12px] text-gray-400">
                          {[c.brand, `${c.deliverables.approved} of ${c.deliverables.total} pieces approved`, due].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      {c.deliverables.review > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-600 px-2 py-0.5 text-[11px] font-semibold text-white">
                          <ClipboardCheck className="h-3 w-3" aria-hidden /> {c.deliverables.review} to review
                        </span>
                      )}
                      {due === "overdue" && (
                        <span className="inline-flex items-center gap-1 text-[12px] text-amber-300">
                          <CalendarClock className="h-3.5 w-3.5" aria-hidden /> Overdue
                        </span>
                      )}
                      <span className="rounded-full border border-white/10 px-2 py-0.5 text-[12px] text-gray-300">{c.status_label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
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
      description="Each client's campaigns, content, Studio projects and review links in one place."
      actions={
        <Link href="/agency/clients" className={secondaryButtonClass}>
          {clients.length > 6 ? `All ${clients.length} clients` : "Open clients"}
        </Link>
      }
    >
      {clients.length === 0 ? (
        <EmptyState title="No clients yet">
          <Link href="/agency/clients" className="text-white underline underline-offset-2">
            Add your first client
          </Link>
          , or name one when you import files.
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
                  {client.active_campaigns} running · {client.files.toLocaleString("en-US")} files · {client.projects} Studio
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

/** The first few things a new Enterprise team does, ticked off from real data. */
function GettingStarted({ overview, campaignsStarted, team }: { overview: Overview; campaignsStarted: boolean; team: number | null }) {
  const [dismissed, setDismissed] = useState(() => {
    try {
      return typeof window !== "undefined" && window.localStorage.getItem(CHECKLIST_KEY) === "1";
    } catch {
      return false;
    }
  });
  const steps = [
    { done: (overview.clients ?? 0) > 0, title: "Add your clients", text: "A workspace and a brand kit per client: the agents follow it.", href: "/agency/clients", cta: "Add a client" },
    { done: (overview.stats.total ?? 0) > 0 || overview.imports.length > 0, title: "Bring in your content", text: "Upload folders or zips, or connect Google Drive, Dropbox, S3 or Figma.", href: "/agency/import", cta: "Import" },
    { done: campaignsStarted, title: "Run a campaign", text: "Brief, creators, deliveries, approvals and posting, per client.", href: "/campaigns/new", cta: "New campaign" },
    { done: (team ?? 0) > 0, title: "Invite your team", text: "Producers, reviewers and freelancers limited to their clients.", href: "/agency/team", cta: "Open Team" },
    { done: overview.collections > 0, title: "Share work with a client", text: "A private review link where they comment and approve.", href: "/agency/collections", cta: "Client links" },
  ];
  const remaining = steps.filter((s) => !s.done).length;
  if (dismissed || remaining === 0) return null;
  return (
    <Panel
      title="Getting started"
      description={`${steps.length - remaining} of ${steps.length} done`}
      actions={
        <button
          type="button"
          onClick={() => {
            setDismissed(true);
            try {
              window.localStorage.setItem(CHECKLIST_KEY, "1");
            } catch {
              // Private mode: it comes back next visit.
            }
          }}
          className="text-xs text-gray-400 hover:text-white"
        >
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
              <p className={`text-sm ${step.done ? "text-gray-400 line-through decoration-white/20" : "text-white"}`}>{step.title}</p>
              {!step.done && <p className="mt-0.5 text-xs text-gray-400">{step.text}</p>}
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
  const [team, setTeam] = useState<number | null>(null);
  const [campaignsStarted, setCampaignsStarted] = useState(false);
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
      .catch((err: Error) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [version]);

  useEffect(() => {
    agencyFetch<{ members: Array<{ status: string }> }>("/api/agency/team")
      .then((data) => setTeam(data.members.filter((m) => m.status === "active").length))
      .catch(() => undefined);
    agencyFetch<{ campaigns: unknown[] }>("/api/campaigns")
      .then((data) => setCampaignsStarted(data.campaigns.length > 0))
      .catch(() => undefined);
  }, []);

  // Keep the numbers moving while imports or analysis are in flight.
  const busy = Boolean(overview && ((overview.stats.queued ?? 0) > 0 || overview.imports.some(importIsActive)));
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => setVersion((v) => v + 1), 10_000);
    return () => clearInterval(timer);
  }, [busy]);

  if (error && !overview) return <Notice tone="error">{error}</Notice>;
  if (!overview) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-12 w-full bg-white/10" />
        <Skeleton className="h-64 w-full bg-white/10" />
      </div>
    );
  }

  const stats = overview.stats;
  const total = stats.total ?? 0;

  return (
    <div className="space-y-4 md:space-y-6">
      <SecurityStrip overview={overview} account={account} team={team} />
      {agents.data && <StalledNotice overview={agents.data} onWoken={agents.refresh} />}
      <GettingStarted overview={overview} campaignsStarted={campaignsStarted} team={team} />
      <CampaignsPanel />
      <ClientsPanel />

      <Panel
        title="Content library"
        description="Every file you bring in is tagged, checked for usage rights, scored by the Decision Layer and audited around the clock."
        actions={
          <>
            <Link href="/agency/library" className={secondaryButtonClass}>
              Open library
            </Link>
            <Link href="/agency/import" className={secondaryButtonClass}>
              Import
            </Link>
          </>
        }
      >
        {total === 0 && overview.imports.length === 0 ? (
          <EmptyState title="No content yet">Upload folders or zip archives, or connect Google Drive, Dropbox, S3 or Figma.</EmptyState>
        ) : (
          <div className="space-y-4">
            {(stats.queued ?? 0) > 0 && (
              <Notice>
                {compactNumber(stats.queued)} {stats.queued === 1 ? "file is" : "files are"} still being analyzed. These numbers update on their own.
              </Notice>
            )}
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4">
              <StatTile label="Files" value={compactNumber(total)} note={formatBytes(stats.bytes)} />
              <StatTile label="Average readiness" value={stats.avg_score != null ? `${stats.avg_score}/100` : "—"} note={`${compactNumber(stats.score_80_plus)} ready (80+)`} />
              <StatTile label="Usage rights to check" value={compactNumber(stats.rights_flagged)} note="Faces, logos, music, watermarks" />
              <StatTile label="Need attention" value={compactNumber(stats.health_flagged)} note={`${compactNumber(stats.health_repaired)} repaired automatically`} />
            </div>
            {overview.imports.length > 0 && (
              <div className="divide-y divide-white/10 rounded-xl border border-white/[0.06] px-3">
                {overview.imports.slice(0, 3).map((row) => (
                  <ImportProgressRow key={row.id} row={row} />
                ))}
              </div>
            )}
          </div>
        )}
      </Panel>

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
            {/* The marketplace listing agent has no place in Enterprise, which never lists (Charles 2026-11-30). */}
            {agents.data.agents.filter((agent) => agent.key !== "listing").map((agent) => (
              <AgentCard key={agent.key} agent={agent} compact />
            ))}
          </div>
        </Panel>
      )}
    </div>
  );
}
