"use client";

import Link from "next/link";
import { useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { postJson } from "@/lib/agency/client";
import { NICHES, RATE_KEYS, type RateKey } from "@/lib/campaigns/catalog";
import {
  EmptyState,
  money,
  Notice,
  Panel,
  Pill,
  primaryButtonClass,
  secondaryButtonClass,
  Transcript,
  type TranscriptLine,
  useLiveData,
} from "@/app/campaigns/ui";

interface BriefQuote {
  id: string;
  status: string;
  status_label: string;
  price_cents: number | null;
  you_receive_cents: number | null;
  counter_cents: number | null;
  transcript: TranscriptLine[];
  expires_at: string | null;
  updated_at: string;
  campaign: {
    id: string;
    name: string;
    status: string;
    due_date: string | null;
    rights_summary: string;
    revisions_included: number;
    brief: {
      title: string;
      summary: string;
      key_messages: string[];
      deliverables: Array<{ title: string; notes: string }>;
      timeline: string;
    } | null;
  };
  brand: { name: string; industry: string | null; website: string | null } | null;
}

interface BriefsView {
  profile: {
    open_to_briefs: boolean;
    niches: string[];
    rates: Partial<Record<RateKey, number>>;
    agent_can_accept: boolean;
    flexibility_percent: number;
  } | null;
  quotes: BriefQuote[];
  jobs: Array<{ id: string; name: string; status: string; status_label: string; due_date: string | null; brand: string | null }>;
}

const WAITING = new Set(["requested"]);
const AGREED = new Set(["ready", "needs_creator", "over_budget", "confirmed"]);

export default function CreatorBriefsPage() {
  const live = useLiveData<BriefsView>("/api/creator/briefs", () => null);
  const view = live.data;
  const [actionError, setError] = useState<string | null>(null);
  const error = actionError ?? live.error;
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  async function act(quote: BriefQuote, action: "confirm" | "decline") {
    let reason: string | null = null;
    if (action === "decline") {
      // Cancel keeps the quote; OK (even empty) declines.
      reason = prompt("Decline this brief? Add a reason if you like — the brand sees it.");
      if (reason === null) return;
    }
    setBusy(quote.id);
    setError(null);
    try {
      await postJson(`/api/creator/briefs/${quote.id}`, { action, reason });
      setNotice(action === "confirm" ? "Confirmed. You'll get the job as soon as the brand pays." : "Declined.");
      live.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const waiting = (view?.quotes ?? []).filter((quote) => WAITING.has(quote.status));
  const agreed = (view?.quotes ?? []).filter((quote) => AGREED.has(quote.status));
  const history = (view?.quotes ?? []).filter((quote) => !WAITING.has(quote.status) && !AGREED.has(quote.status) && quote.status !== "hired");
  const activeJobs = (view?.jobs ?? []).filter((job) => ["in_production", "delivering"].includes(job.status));

  return (
    <div className="space-y-4 p-4 md:space-y-6 md:p-6">
      <header>
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight">Briefs</h1>
        <p className="mt-1 max-w-2xl text-sm text-gray-400">
          Brands&apos; matching agents find you from your campaign profile, and your agent agrees a price from your own
          rates. You only ever work for what you said yes to.
        </p>
      </header>

      {error && <Notice tone="error">{error}</Notice>}
      {notice && <Notice tone="success">{notice}</Notice>}

      {!view ? (
        <Skeleton className="h-40 w-full bg-white/10" />
      ) : (
        <>
          <ProfileSummary profile={view.profile} />

          {activeJobs.length > 0 && (
            <Panel title="Jobs in progress" actions={<Link href="/creator/jobs" className={secondaryButtonClass}>All jobs</Link>}>
              <ul className="divide-y divide-white/5">
                {activeJobs.map((job) => (
                  <li key={job.id} className="flex items-center justify-between gap-2 py-2.5 text-sm">
                    <Link href={`/creator/jobs/${job.id}`} className="text-white hover:text-red-200">{job.name}</Link>
                    <span className="text-xs text-gray-400">{[job.brand, job.due_date ? `due ${job.due_date}` : null].filter(Boolean).join(" · ")}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          <Panel title="Waiting for you" description="A brand picked you. Confirm to take the job; they pay before you start.">
            {waiting.length === 0 ? (
              <EmptyState title="Nothing waiting">When a brand picks you, it shows up here and in your email.</EmptyState>
            ) : (
              <div className="space-y-3">
                {waiting.map((quote) => (
                  <QuoteCard key={quote.id} quote={quote} open={open === quote.id} onToggle={() => setOpen(open === quote.id ? null : quote.id)}>
                    <div className="flex flex-wrap gap-2">
                      <button className={primaryButtonClass} disabled={busy !== null} onClick={() => act(quote, "confirm")}>
                        Confirm: you receive {money(quote.you_receive_cents)}
                      </button>
                      <button className={secondaryButtonClass} disabled={busy !== null} onClick={() => act(quote, "decline")}>
                        Decline
                      </button>
                    </div>
                  </QuoteCard>
                ))}
              </div>
            )}
          </Panel>

          <Panel
            title="Your agent's quotes"
            description="Shortlists your agent priced. If you let your agent accept, the brand can hire you straight away at these prices."
          >
            {agreed.length === 0 ? (
              <EmptyState title="No quotes yet">{view.profile?.open_to_briefs ? "Your agent quotes as soon as a brand's matching agent shortlists you." : "Open your profile to briefs to start getting quotes."}</EmptyState>
            ) : (
              <div className="space-y-3">
                {agreed.map((quote) => (
                  <QuoteCard key={quote.id} quote={quote} open={open === quote.id} onToggle={() => setOpen(open === quote.id ? null : quote.id)}>
                    {quote.status !== "confirmed" && (
                      <button className="text-xs text-gray-400 hover:text-red-300" disabled={busy !== null} onClick={() => act(quote, "decline")}>
                        Not for me
                      </button>
                    )}
                  </QuoteCard>
                ))}
              </div>
            )}
          </Panel>

          {history.length > 0 && (
            <Panel title="Earlier">
              <ul className="divide-y divide-white/5 text-sm">
                {history.map((quote) => (
                  <li key={quote.id} className="flex flex-wrap justify-between gap-2 py-2">
                    <span className="text-gray-300">{quote.campaign.name}</span>
                    <span className="text-xs text-gray-500">{[quote.brand?.name, quote.status_label].filter(Boolean).join(" · ")}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </>
      )}
    </div>
  );
}

function ProfileSummary({ profile }: { profile: BriefsView["profile"] }) {
  if (!profile || !profile.open_to_briefs) {
    return (
      <Panel title="Get briefs from brands">
        <p className="text-sm text-gray-300">
          Set your niches, platforms and rates, and brands&apos; matching agents start shortlisting you. Your agent never
          agrees less than you allow.
        </p>
        <Link href="/creator/briefs/profile" className={`${primaryButtonClass} mt-4`}>
          {profile ? "Open my profile to briefs" : "Set up my campaign profile"}
        </Link>
      </Panel>
    );
  }
  const rates = (Object.keys(RATE_KEYS) as RateKey[]).filter((key) => profile.rates[key]);
  return (
    <Panel
      title="Your campaign profile"
      actions={<Link href="/creator/briefs/profile" className={secondaryButtonClass}>Edit</Link>}
    >
      <div className="flex flex-wrap gap-2 text-xs">
        <Pill tone="good">Open to briefs</Pill>
        {profile.niches.map((niche) => (
          <Pill key={niche}>{NICHES[niche] ?? niche}</Pill>
        ))}
      </div>
      <p className="mt-3 text-xs text-gray-400">
        {rates.map((key) => `${RATE_KEYS[key].label} ${money(profile.rates[key])}`).join(" · ")}
        {` · your agent can go ${profile.flexibility_percent}% lower to fit a budget`}
        {profile.agent_can_accept ? " · and accepts for you" : " · and asks you first"}
      </p>
    </Panel>
  );
}

function QuoteCard({
  quote,
  open,
  onToggle,
  children,
}: {
  quote: BriefQuote;
  open: boolean;
  onToggle: () => void;
  children?: React.ReactNode;
}) {
  const brief = quote.campaign.brief;
  return (
    <div className="rounded-2xl border border-white/10 p-4 bg-[#121214]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-wide text-red-300">{quote.brand?.name ?? "Brand"}</p>
          <p className="mt-0.5 text-base text-white">{brief?.title || quote.campaign.name}</p>
          <p className="mt-0.5 text-xs text-gray-500">
            {[quote.brand?.industry, quote.campaign.due_date ? `due ${quote.campaign.due_date}` : null, quote.campaign.rights_summary].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div className="text-right">
          {quote.you_receive_cents != null && (
            <>
              <p className="text-lg text-white">{money(quote.you_receive_cents)}</p>
              <p className="text-[11px] text-gray-500">you receive, from a price of {money(quote.price_cents)}</p>
            </>
          )}
          {quote.status === "over_budget" && quote.counter_cents != null && (
            <p className="text-xs text-amber-200">Your lowest is {money(quote.counter_cents)}; the budget is below it</p>
          )}
          <Pill tone={quote.status === "requested" ? "warn" : quote.status === "over_budget" ? "neutral" : "good"}>{quote.status_label}</Pill>
        </div>
      </div>
      {brief?.summary && <p className="mt-3 text-sm text-gray-300">{brief.summary}</p>}
      {quote.status === "requested" && quote.expires_at && (
        <p className="mt-2 text-xs text-amber-200">Answer by {new Date(quote.expires_at).toLocaleString()}.</p>
      )}
      <button className="mt-3 text-xs text-gray-400 hover:text-white" onClick={onToggle}>
        {open ? "Less" : "Deliverables and how the price was agreed"}
      </button>
      {open && (
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          <div className="text-sm">
            <p className="text-xs uppercase tracking-wide text-gray-500">Deliverables</p>
            <ul className="mt-1 space-y-1">
              {(brief?.deliverables ?? []).map((piece) => (
                <li key={piece.title} className="text-gray-300">
                  <span className="text-white">{piece.title}</span>
                  {piece.notes && <span className="text-gray-400"> — {piece.notes}</span>}
                </li>
              ))}
            </ul>
            {brief?.timeline && <p className="mt-2 text-xs text-gray-500">{brief.timeline}</p>}
          </div>
          <Transcript lines={quote.transcript} viewer="creator" />
        </div>
      )}
      {children && <div className="mt-3">{children}</div>}
    </div>
  );
}
