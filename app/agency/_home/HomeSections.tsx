"use client";

// The Enterprise home's sections: the headline, what needs this person, every running campaign on its
// milestone track, and the agents at work (their conversations with creators' agents, and their latest moves).

import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowRight, BellRing, Bot, CheckCircle2, ClipboardCheck, FlaskConical, Handshake, Lock, Megaphone, MessageSquareText, PlayCircle, Plus, UserRound } from "lucide-react";
import AgentConversation from "@/app/components/enterprise/AgentConversation";
import MilestoneTrack from "@/app/components/enterprise/MilestoneTrack";
import { formatUsd } from "@/lib/campaigns/catalog";
import { agentsLine, dueLabel, greeting, headline, type NextMove } from "@/lib/enterprise/homeRules";
import { EmptyState, Panel, primaryButtonClass, relativeTime, secondaryButtonClass } from "../ui";
import type { HomeData } from "./useHome";

export const DEMO_HREF = "/enterprise/demo";
export const STARTER_HREF = "/campaigns/new?starter=1";

function Figure({ label, value, note, live = false }: { label: string; value: ReactNode; note: string; live?: boolean }) {
  return (
    <div className="rounded-2xl border border-white/[0.06] bg-[#0d0d0f]/80 p-4">
      <dt className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-gray-400">
        {live && <span className="kz-live h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden />}
        {label}
      </dt>
      <dd className="mt-2 text-3xl font-semibold tabular-nums text-white md:text-4xl">{value}</dd>
      <dd className="mt-1 text-[12px] text-gray-400">{note}</dd>
    </div>
  );
}

/** The headline: how many campaigns are running, how many things need this person, what the agents did. */
export function HomeHero({ data, now }: { data: HomeData; now: number }) {
  const { counts, permissions } = data;
  const needs = data.needs_you.length;
  return (
    <section className="relative overflow-hidden rounded-3xl border border-white/[0.06] bg-[#121214] px-5 py-7 md:px-10 md:py-10">
      <div className="pointer-events-none absolute inset-0" aria-hidden>
        <div className="kz-orb-a absolute -left-24 -top-28 h-80 w-80 rounded-full bg-white/[0.035] blur-3xl" />
        <div className="kz-orb-b absolute -bottom-32 right-10 h-80 w-80 rounded-full bg-white/[0.03] blur-3xl" />
      </div>
      <div className="relative grid gap-8 lg:grid-cols-[minmax(0,1fr)_440px] lg:items-end">
        <div className="max-w-2xl">
          <p className="text-[12px] font-semibold uppercase tracking-[0.25em] text-rose-400">{greeting(new Date(now).getHours())}</p>
          <h2 className="mt-3 text-3xl font-semibold leading-[1.1] tracking-tight text-white md:text-5xl">{headline(counts.running, needs, permissions)}</h2>
          <p className="mt-4 text-[15px] leading-relaxed text-gray-400">{agentsLine(counts.agent_moves_this_week, counts.running)}</p>
          <div className="mt-6 flex flex-wrap gap-3">
            {permissions.edit && (
              <Link href="/campaigns/new" className={primaryButtonClass}>
                <Plus className="h-4 w-4" aria-hidden /> New campaign
              </Link>
            )}
            <Link href={DEMO_HREF} className={secondaryButtonClass}>
              <PlayCircle className="h-4 w-4" aria-hidden /> Watch a campaign run
            </Link>
            {permissions.edit && (
              <Link href={STARTER_HREF} className={secondaryButtonClass}>
                <FlaskConical className="h-4 w-4" aria-hidden /> Start a starter campaign
              </Link>
            )}
          </div>
        </div>
        <dl className="grid grid-cols-3 gap-3">
          <Figure label="Running" value={counts.running} note={`${counts.finished} finished`} />
          <Figure label="Approved" value={counts.pieces_approved} note={`of ${counts.pieces_total} pieces`} />
          <Figure label="Agent moves" value={counts.agent_moves_this_week} note="this week" live />
        </dl>
      </div>
    </section>
  );
}

/** Everything waiting on this person, most urgent first. Viewers act on nothing, so they don't see it. */
export function NeedsYou({ data, now }: { data: HomeData; now: number }) {
  const { permissions } = data;
  if (!permissions.edit && !permissions.approve) return null;
  const items = data.needs_you;
  const shown = items.slice(0, 8);
  return (
    <Panel
      title={
        <span className="inline-flex items-center gap-2">
          <BellRing className="h-4 w-4 text-gray-300" aria-hidden /> Your to-do list
        </span>
      }
      description="What only you can do: approve a brief, pick a creator, review finished videos. Most urgent first; the agents handle the rest."
    >
      {items.length === 0 ? (
        <p className="flex items-center gap-2 text-[14px] text-gray-300">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-300" aria-hidden />
          Your to-do list is clear. When something needs you, it shows up here and in your notifications.
        </p>
      ) : (
        <ul className="space-y-2">
          {shown.map((item, index) => {
            const due = dueLabel(item.due_date, now);
            return (
              <li key={item.key} className="flex flex-wrap items-center gap-3 rounded-xl border border-white/[0.06] bg-[#0d0d0f] p-3 sm:flex-nowrap">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] text-gray-300" aria-hidden>
                  {item.kind === "approval" ? <ClipboardCheck className="h-4 w-4" /> : item.kind === "message" ? <MessageSquareText className="h-4 w-4" /> : <Megaphone className="h-4 w-4" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-medium text-white">{item.title}</span>
                  <span className="block text-[12px] text-gray-400">{item.detail}</span>
                </span>
                {/* On a phone the due date and the button take their own row, so the title keeps the width. */}
                <span className="flex w-full items-center justify-end gap-3 sm:w-auto sm:shrink-0">
                  {due && (
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[11px] ${due === "overdue" ? "border-amber-400/40 text-amber-200" : "border-white/10 text-gray-300"}`}
                    >
                      {due}
                    </span>
                  )}
                  <Link href={item.href} className={index === 0 ? primaryButtonClass : secondaryButtonClass}>
                    {item.cta}
                  </Link>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {items.length > shown.length && <p className="mt-3 text-[12px] text-gray-400">And {items.length - shown.length} more after these.</p>}
    </Panel>
  );
}

function MoveLine({ move }: { move: NextMove }) {
  if (move.who === "you") {
    return (
      <p className="flex items-start gap-2 text-[13px] text-white">
        <ArrowRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" aria-hidden />
        <span>
          <span className="font-semibold">Your move:</span> {move.text}
        </span>
      </p>
    );
  }
  if (move.who === "agent") {
    return (
      <p className="flex items-start gap-2 text-[13px] text-gray-300">
        <Bot className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" aria-hidden />
        <span>
          <span className="font-medium text-gray-100">{move.actor}</span> {move.text}
        </span>
      </p>
    );
  }
  return (
    <p className="flex items-start gap-2 text-[13px] text-gray-300">
      {move.who === "creator" || move.who === "team" ? (
        <UserRound className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gray-400" aria-hidden />
      ) : (
        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" aria-hidden />
      )}
      <span>{move.text}</span>
    </p>
  );
}

/** Every running campaign on its milestone track, with who has the next move. */
export function CampaignProgress({ data, now }: { data: HomeData; now: number }) {
  const more = data.counts.running - data.campaigns.length;
  return (
    <Panel
      title={
        <span className="inline-flex items-center gap-2">
          <Megaphone className="h-4 w-4 text-gray-300" aria-hidden /> Campaign progress
        </span>
      }
      description="Where every running campaign is, from the brief to the last post, and who has the next move."
      actions={
        <Link href="/campaigns" className={secondaryButtonClass}>
          All campaigns
        </Link>
      }
    >
      {data.campaigns.length === 0 ? (
        <EmptyState title="No campaigns running">
          Start one for a client and follow it here, milestone by milestone.{" "}
          <Link href={DEMO_HREF} className="text-white underline underline-offset-2">
            Watch a campaign run
          </Link>
          {data.permissions.edit && (
            <>
              {" "}
              or{" "}
              <Link href={STARTER_HREF} className="text-white underline underline-offset-2">
                start a starter campaign
              </Link>
            </>
          )}
          .
        </EmptyState>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {data.campaigns.map((c) => {
            const due = dueLabel(c.due_date, now);
            const percent = c.pieces.total > 0 ? Math.round((100 * c.pieces.approved) / c.pieces.total) : 0;
            return (
              <li key={c.id}>
                <Link href={`/campaigns/${c.id}`} className="block h-full rounded-2xl border border-white/[0.06] bg-[#0d0d0f] p-4 transition-colors hover:border-white/20 md:p-5">
                  <div className="flex items-start gap-3">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-semibold text-white">{c.name}</span>
                      <span className="block truncate text-[12px] text-gray-400">{[c.brand, c.status_label].filter(Boolean).join(" · ")}</span>
                    </span>
                    {due && (
                      <span
                        className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] ${due === "overdue" ? "border-amber-400/40 text-amber-200" : "border-white/10 text-gray-300"}`}
                      >
                        {due}
                      </span>
                    )}
                  </div>
                  <div className="mt-5">
                    <MilestoneTrack milestones={c.milestones} />
                  </div>
                  <MoveLine move={c.next} />
                  {c.pieces.total > 0 && (
                    <div className="mt-3">
                      <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]" aria-hidden>
                        <div className="h-full rounded-full bg-white/70 transition-[width] duration-700" style={{ width: `${percent}%` }} />
                      </div>
                      <p className="mt-1 text-[12px] text-gray-400">
                        {c.pieces.approved} of {c.pieces.total} pieces approved
                        {c.pieces.review > 0 ? ` · ${c.pieces.review} to review` : ""}
                      </p>
                    </div>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {more > 0 && (
        <p className="mt-3 text-[12px] text-gray-400">
          {more} more in{" "}
          <Link href="/campaigns" className="text-white underline underline-offset-2">
            All campaigns
          </Link>
          .
        </p>
      )}
    </Panel>
  );
}

function CreatorMark({ name, url }: { name: string; url: string | null }) {
  if (url) {
    // eslint-disable-next-line @next/next/no-img-element -- creators' avatars come from many hosts
    return <img src={url} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" />;
  }
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-[13px] font-semibold text-gray-200" aria-hidden>
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

function ConversationCard({ c }: { c: HomeData["conversations"][number] }) {
  const price = c.total_cents ?? c.counter_cents;
  return (
    <article className="rounded-2xl border border-white/[0.06] bg-[#0d0d0f] p-4">
      <header className="flex items-center gap-3">
        <CreatorMark name={c.creator.name} url={c.creator.avatar_url} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-medium text-white">
            {c.creator.name}
            {c.creator.level && <span className="font-normal text-gray-400"> · {c.creator.level}</span>}
          </span>
          <Link href={`/campaigns/${c.campaign_id}`} className="block truncate text-[12px] text-gray-400 hover:text-white">
            {c.campaign_name}
          </Link>
        </span>
        <span className="shrink-0 rounded-full border border-white/10 px-2 py-0.5 text-[11px] text-gray-200" title="How well they fit the brief, out of 100">
          Fit {c.match_score}/100
        </span>
      </header>
      {c.reasons.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Why the matching agent picked them">
          {c.reasons.map((reason) => (
            <li key={reason} className="rounded-full bg-white/[0.06] px-2.5 py-1 text-[11px] text-gray-300">
              {reason}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4">
        <AgentConversation creator={c.creator.name} messages={c.messages} />
      </div>
      <footer className="mt-4 flex items-center justify-between gap-3 border-t border-white/[0.06] pt-3 text-[12px]">
        <span className="text-gray-300">{c.status_label}</span>
        {price != null && <span className="font-semibold tabular-nums text-white">{formatUsd(price)}</span>}
      </footer>
    </article>
  );
}

/** The agents at work: what they said to the creators' agents, and what they did last. */
export function AgentsAtWork({ data }: { data: HomeData }) {
  return (
    <Panel
      title={
        <span className="inline-flex items-center gap-2">
          <Bot className="h-4 w-4 text-gray-300" aria-hidden /> Agents at work
        </span>
      }
      description="Your agents and the creators' own agents, working on your campaigns. Prices come from each creator's rate card and your budget, so the agents can only agree inside those limits."
      actions={
        <Link href="/agency/agents" className={secondaryButtonClass}>
          All agents
        </Link>
      }
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div>
          <h3 className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-white">
            <Handshake className="h-4 w-4 text-gray-300" aria-hidden /> Agent to agent
          </h3>
          {data.conversations.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/10 p-5">
              <p className="text-[14px] font-medium text-gray-100">No negotiations yet</p>
              <p className="mt-1 text-[13px] text-gray-400">
                When you approve a brief, the matching agent shortlists the creators who fit it best, and your agent asks each
                creator&apos;s agent for a price, inside your budget and the creator&apos;s own limits. Every message shows up here.
              </p>
              <Link href={`${DEMO_HREF}#negotiation`} className={`${secondaryButtonClass} mt-4`}>
                <PlayCircle className="h-4 w-4" aria-hidden /> Watch the agents negotiate
              </Link>
            </div>
          ) : (
            <div className="space-y-3">
              {data.conversations.slice(0, 2).map((c) => (
                <ConversationCard key={c.id} c={c} />
              ))}
            </div>
          )}
        </div>
        <div>
          <h3 className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-white">
            <span className="kz-live h-2 w-2 rounded-full bg-emerald-400" aria-hidden /> Latest moves
          </h3>
          {data.moves.length === 0 ? (
            <p className="text-[13px] text-gray-400">Each move your agents make on a campaign shows up here as it happens.</p>
          ) : (
            <ol className="space-y-4 border-l border-white/10 pl-4">
              {data.moves.map((m) => (
                <li key={m.id} className="relative">
                  <span className="absolute -left-[20.5px] top-1.5 h-2 w-2 rounded-full bg-white/40" aria-hidden />
                  <p className="text-[12px] text-gray-400">
                    <span className="font-medium text-gray-200">{m.actor}</span> ·{" "}
                    <Link href={`/campaigns/${m.campaign_id}`} className="hover:text-white">
                      {m.campaign_name}
                    </Link>{" "}
                    · {relativeTime(m.at)}
                    {m.times > 1 && <span className="ml-1.5 rounded-full bg-white/[0.06] px-1.5 py-0.5 text-[11px] text-gray-300">{m.times} times</span>}
                  </p>
                  <p className="mt-0.5 line-clamp-2 text-[13px] text-gray-300">{m.message}</p>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </Panel>
  );
}

/**
 * The latest messages across every campaign's thread: the team, the creators, at a glance, each a click from
 * its thread (Charles 2026-12-04: "easy to monitor, easy to coordinate").
 */
export function TeamMessages({ data }: { data: HomeData }) {
  const messages = data.messages ?? [];
  return (
    <Panel
      title={
        <span className="inline-flex items-center gap-2">
          <MessageSquareText className="h-4 w-4 text-gray-300" aria-hidden /> Latest messages
        </span>
      }
      description="Every campaign has a thread for your team, the creator, the client's notes and the agents. @mention a teammate and they're notified."
    >
      {messages.length === 0 ? (
        <p className="text-[13px] text-gray-400">
          No messages this week. Open a campaign and write in its thread: plan with your team, or talk to the creator.
        </p>
      ) : (
        <ul className="divide-y divide-white/[0.06]">
          {messages.map((m) => (
            <li key={m.id}>
              <Link href={`/campaigns/${m.campaign_id}#thread`} className="group flex gap-3 py-3 first:pt-0 last:pb-0">
                <span
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                    m.from === "creator" ? "bg-violet-500/15 text-violet-200" : "bg-white/[0.08] text-gray-200"
                  }`}
                  aria-hidden
                >
                  {m.author.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?"}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-2 text-[12px] text-gray-400">
                    <span className="font-medium text-white">{m.mine ? "You" : m.author}</span>
                    {m.from === "creator" && <span>Creator</span>}
                    <span>in {m.campaign_name}</span>
                    {m.team_only && (
                      <span className="inline-flex items-center gap-0.5">
                        <Lock className="h-3 w-3" aria-hidden /> Team only
                      </span>
                    )}
                    {m.mentions_you && <span className="text-rose-300">Mentions you</span>}
                    <span>· {relativeTime(m.at)}</span>
                  </span>
                  <span className="mt-0.5 block truncate text-[13px] text-gray-200 group-hover:text-white">{m.text}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
