"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { RotateCcw, Search } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { agencyFetch } from "@/lib/agency/client";
import { PLATFORMS, type Platform } from "@/lib/campaigns/catalog";
import { isHistory, type Results } from "@/lib/campaigns/historyRules";
import { EmptyState, inputClass, money, Notice, Panel, Pill, primaryButtonClass, relativeTime, secondaryButtonClass } from "./ui";

interface CampaignListItem {
  id: string;
  name: string;
  brand: string | null;
  status: string;
  status_label: string;
  stage: string | null;
  autopilot: boolean;
  production?: "creator" | "agent" | "team";
  budget_cents: number;
  due_date: string | null;
  platforms: string[];
  deliverables: { total: number; approved: number; review: number };
  created_at: string;
  made_by?: string;
  delivered_at?: string | null;
  completed_at?: string | null;
  cancelled_at?: string | null;
  paid_cents?: number | null;
  results?: Results | null;
}

/** Statuses where the brand is the one who has to do something. */
const NEEDS_BRAND = new Set(["brief_review", "choosing", "awaiting_payment"]);

const MADE_BY_FILTERS = { all: "Anyone", creator: "Creators", team: "In-house", agent: "Agent" } as const;
type MadeByFilter = keyof typeof MADE_BY_FILTERS;

const compact = (n: number) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);
const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : null);

export default function CampaignsPage() {
  return (
    <Suspense>
      <Campaigns />
    </Suspense>
  );
}

function Campaigns() {
  const router = useRouter();
  const params = useSearchParams();
  // A tab in the address, so History can be linked to and comes back on Back.
  const tab = params.get("tab") === "history" ? "history" : "running";
  const [campaigns, setCampaigns] = useState<CampaignListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    agencyFetch<{ campaigns: CampaignListItem[] }>("/api/campaigns")
      .then((data) => setCampaigns(data.campaigns))
      .catch((err: Error) => setError(err.message));
  }, []);

  const running = (campaigns ?? []).filter((campaign) => !isHistory(campaign.status));
  const past = (campaigns ?? []).filter((campaign) => isHistory(campaign.status));
  const needsYou = running.filter((campaign) => NEEDS_BRAND.has(campaign.status) || campaign.deliverables.review > 0);
  const setTab = (next: "running" | "history") => router.replace(next === "history" ? "/campaigns?tab=history" : "/campaigns", { scroll: false });

  return (
    <div className="space-y-4 md:space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-gray-400">
          Agents write the brief, shortlist the three best-fit creators — ranked on fit, budget, track record and brand
          reviews — and agree a price with each creator&apos;s agent, so every option is ready to hire. They check every
          delivery against the platform and post the approved work. You approve the brief, pick the creator, sign off the
          final cut and rate their work.
        </p>
        <Link href="/campaigns/new" className={primaryButtonClass}>
          New campaign
        </Link>
      </div>

      {error && <Notice tone="error">{error}</Notice>}

      {campaigns === null && !error ? (
        <div className="space-y-3">
          <Skeleton className="h-20 w-full bg-white/10" />
          <Skeleton className="h-20 w-full bg-white/10" />
        </div>
      ) : campaigns && campaigns.length === 0 ? (
        <EmptyState title="No campaigns yet">
          Start one: say what you&apos;re promoting, what you need made and your budget. The brief agent drafts the
          brief in a minute or two.
        </EmptyState>
      ) : (
        <>
          <div className="flex gap-1 rounded-full border border-white/10 p-1 self-start w-fit" role="tablist" aria-label="Campaigns">
            {(["running", "history"] as const).map((key) => (
              <button
                key={key}
                role="tab"
                aria-selected={tab === key}
                onClick={() => setTab(key)}
                className={`rounded-full px-4 py-1.5 text-sm transition-colors ${tab === key ? "bg-white text-black" : "text-gray-400 hover:text-white"}`}
              >
                {key === "running" ? `Running (${running.length})` : `History (${past.length})`}
              </button>
            ))}
          </div>

          {tab === "running" ? (
            <>
              {needsYou.length > 0 && (
                <Panel title="Waiting on you">
                  <ul className="divide-y divide-white/5">
                    {needsYou.map((campaign) => (
                      <li key={campaign.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                        <Link href={`/campaigns/${campaign.id}`} className="text-sm text-white hover:text-red-200">
                          {campaign.name}
                        </Link>
                        <span className="text-xs text-amber-200">
                          {campaign.deliverables.review > 0
                            ? `${campaign.deliverables.review} deliver${campaign.deliverables.review === 1 ? "y" : "ies"} to review`
                            : campaign.status_label}
                        </span>
                      </li>
                    ))}
                  </ul>
                </Panel>
              )}
              <Panel title="Running campaigns">
                {running.length === 0 ? (
                  <p className="text-sm text-gray-400">
                    Nothing running.{" "}
                    {past.length > 0 && (
                      <button className="text-white underline-offset-2 hover:underline" onClick={() => setTab("history")}>
                        Run one from your history
                      </button>
                    )}
                  </p>
                ) : (
                  <ul className="divide-y divide-white/5">
                    {running.map((campaign) => (
                      <RunningRow key={campaign.id} campaign={campaign} />
                    ))}
                  </ul>
                )}
              </Panel>
            </>
          ) : (
            <History campaigns={past} />
          )}
        </>
      )}
    </div>
  );
}

function RunningRow({ campaign }: { campaign: CampaignListItem }) {
  return (
    <li>
      <Link href={`/campaigns/${campaign.id}`} className="flex flex-wrap items-center justify-between gap-3 py-3 hover:bg-white/[0.02]">
        <div className="min-w-0">
          <p className="truncate text-sm text-white">{campaign.name}</p>
          <p className="mt-0.5 text-xs text-gray-500">
            {[
              campaign.brand,
              campaign.platforms.map((platform) => PLATFORMS[platform as Platform]?.label ?? platform).join(", "),
              campaign.production === "creator" || !campaign.production ? money(campaign.budget_cents) : campaign.made_by,
              campaign.due_date ? `due ${campaign.due_date}` : null,
              `created ${relativeTime(campaign.created_at)}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {campaign.autopilot && <Pill tone="info">Autopilot</Pill>}
          {campaign.deliverables.total > 0 && (
            <span className="text-xs text-gray-400">
              {campaign.deliverables.approved}/{campaign.deliverables.total} approved
            </span>
          )}
          <Pill tone={NEEDS_BRAND.has(campaign.status) ? "warn" : "neutral"}>{campaign.status_label}</Pill>
        </div>
      </Link>
    </li>
  );
}

/** Every finished campaign, searchable, each with its record and "Run it again". */
function History({ campaigns }: { campaigns: CampaignListItem[] }) {
  const [query, setQuery] = useState("");
  const [brand, setBrand] = useState("all");
  const [madeBy, setMadeBy] = useState<MadeByFilter>("all");
  const [showCancelled, setShowCancelled] = useState(false);
  const brands = useMemo(() => [...new Set(campaigns.map((c) => c.brand).filter((b): b is string => Boolean(b)))].sort(), [campaigns]);

  const shown = campaigns
    .filter((c) => showCancelled || c.status !== "cancelled")
    .filter((c) => brand === "all" || c.brand === brand)
    .filter((c) => madeBy === "all" || (c.production ?? "creator") === madeBy)
    .filter((c) => {
      const q = query.trim().toLowerCase();
      return !q || [c.name, c.brand, c.made_by].some((v) => v?.toLowerCase().includes(q));
    })
    .sort((a, b) => Date.parse(b.delivered_at ?? b.cancelled_at ?? b.created_at) - Date.parse(a.delivered_at ?? a.cancelled_at ?? a.created_at));
  const cancelled = campaigns.filter((c) => c.status === "cancelled").length;

  if (campaigns.length === 0) {
    return (
      <EmptyState title="No finished campaigns yet">
        Delivered campaigns land here with their full record: who made them, what they cost, every piece and what the posts did. Run any of
        them again in two clicks.
      </EmptyState>
    );
  }

  return (
    <Panel title="Campaign history" description="Every delivered campaign and its record. Run one again to reuse its brief, deliverables, budget, creator or schedule.">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <label className="relative min-w-52 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" aria-hidden />
          <input className={`${inputClass} pl-9`} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by campaign, client or creator" aria-label="Search history" />
        </label>
        {brands.length > 1 && (
          <select className={`${inputClass} w-full! sm:w-auto!`} value={brand} onChange={(e) => setBrand(e.target.value)} aria-label="Client">
            <option value="all">Every client</option>
            {brands.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        )}
        <select className={`${inputClass} w-full! sm:w-auto!`} value={madeBy} onChange={(e) => setMadeBy(e.target.value as MadeByFilter)} aria-label="Made by">
          {(Object.keys(MADE_BY_FILTERS) as MadeByFilter[]).map((key) => (
            <option key={key} value={key}>
              Made by: {MADE_BY_FILTERS[key]}
            </option>
          ))}
        </select>
        {cancelled > 0 && (
          <label className="flex items-center gap-2 text-xs text-gray-400">
            <input type="checkbox" className="accent-rose-500" checked={showCancelled} onChange={(e) => setShowCancelled(e.target.checked)} />
            Show cancelled ({cancelled})
          </label>
        )}
      </div>

      {shown.length === 0 ? (
        <p className="text-sm text-gray-400">Nothing matches. Try another search.</p>
      ) : (
        <ul className="divide-y divide-white/5">
          {shown.map((c) => (
            <HistoryRow key={c.id} campaign={c} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

function HistoryRow({ campaign: c }: { campaign: CampaignListItem }) {
  const finished = day(c.delivered_at ?? c.cancelled_at);
  const facts = [
    c.brand,
    c.made_by,
    c.deliverables.total > 0 ? `${c.deliverables.approved} of ${c.deliverables.total} pieces approved` : null,
    typeof c.paid_cents === "number" ? (c.paid_cents > 0 ? `${money(c.paid_cents)} paid` : "nothing paid") : null,
    c.results && c.results.posted > 0 ? `${c.results.posted} posted` : null,
    c.results?.views ? `${compact(c.results.views)} views` : null,
  ].filter(Boolean);
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <Link href={`/campaigns/${c.id}`} className="min-w-0 flex-1 basis-72 hover:opacity-90">
        <p className="truncate text-sm text-white">{c.name}</p>
        <p className="mt-0.5 text-xs text-gray-500">{facts.join(" · ")}</p>
      </Link>
      <div className="flex items-center gap-2">
        <span className="text-xs text-gray-500">{finished}</span>
        <Pill tone={c.status === "cancelled" ? "bad" : "good"}>{c.status_label}</Pill>
        <Link href={`/campaigns/new?from=${c.id}`} className={`${secondaryButtonClass} inline-flex items-center gap-1.5`}>
          <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Run it again
        </Link>
      </div>
    </li>
  );
}
