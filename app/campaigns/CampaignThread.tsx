"use client";

// A campaign's thread on the brand's page and the creator's job page (rules in lib/campaigns/threadRules.ts):
// people's messages as a chat, with the agents' moves, the client's notes and the approval steps between them.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { AtSign, Bot, ClipboardCheck, Lock, MessageSquareText, Send, UserRound } from "lucide-react";
import { postJson } from "@/lib/agency/client";
import {
  MESSAGE_MAX,
  eventEntry,
  insertMention,
  mentionMatches,
  mentionQuery,
  mergeThread,
  type EventRow,
  type Teammate,
  type ThreadAudience,
  type ThreadEntry,
} from "@/lib/campaigns/threadRules";
import { Notice, Panel, inputClass, primaryButtonClass, relativeTime, useLiveData } from "./ui";

type Filter = "all" | "people" | "agents";

const FILTERS: Array<[Filter, string]> = [
  ["all", "All"],
  ["people", "People"],
  ["agents", "Agents"],
];

const isPeople = (entry: ThreadEntry) => entry.kind === "message" || entry.kind === "client" || entry.kind === "approval";

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]!.toUpperCase())
    .join("");
}

function Badge({ text }: { text: string }) {
  const tone = /^Approved/.test(text)
    ? "border-emerald-400/30 text-emerald-200"
    : /changes/.test(text)
      ? "border-amber-400/30 text-amber-200"
      : "border-white/10 text-gray-300";
  return <span className={`rounded-full border px-1.5 py-px text-[10px] ${tone}`}>{text}</span>;
}

function Entry({ entry }: { entry: ThreadEntry }) {
  if (entry.kind === "move") {
    return (
      <li className="flex gap-2 px-1 text-[12px] text-gray-400">
        <Bot className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gray-500" aria-hidden />
        <p className="min-w-0">
          <span className="text-gray-300">{entry.name}</span> · {entry.text}
          <span className="text-gray-600"> · {relativeTime(entry.at)}</span>
        </p>
      </li>
    );
  }
  if (entry.kind === "approval") {
    return (
      <li className="flex gap-2 px-1 text-[12px] text-gray-400">
        <ClipboardCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gray-500" aria-hidden />
        <p className="min-w-0">
          <span className="text-gray-300">{entry.mine ? "You" : entry.name}</span> {entry.badge && <Badge text={entry.badge} />} {entry.text}
          <span className="text-gray-600"> · {relativeTime(entry.at)}</span>
        </p>
      </li>
    );
  }
  const own = entry.mine;
  return (
    <li className={`flex gap-2 ${own ? "flex-row-reverse" : ""}`}>
      {!own && (
        <span
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ${
            entry.from === "client" ? "bg-sky-500/15 text-sky-200" : entry.from === "creator" ? "bg-violet-500/15 text-violet-200" : "bg-white/[0.08] text-gray-200"
          }`}
          aria-hidden
        >
          {entry.from === "client" ? <UserRound className="h-3.5 w-3.5" /> : initials(entry.name) || "?"}
        </span>
      )}
      <div className={`min-w-0 max-w-[88%] ${own ? "items-end text-right" : ""} flex flex-col`}>
        <p className="flex flex-wrap items-center gap-1.5 text-[11px] text-gray-500">
          <span className="text-gray-300">{own ? "You" : entry.name}</span>
          {entry.role && !own && <span>{entry.role}</span>}
          {entry.badge && <Badge text={entry.badge} />}
          {entry.audience === "team" && (
            <span className="inline-flex items-center gap-0.5" title="Only your team sees this">
              <Lock className="h-3 w-3" aria-hidden /> Team only
            </span>
          )}
          <span>· {relativeTime(entry.at)}</span>
        </p>
        <p
          className={`mt-1 whitespace-pre-line break-words rounded-2xl border px-3 py-2 text-left text-[13px] leading-relaxed ${
            own ? "border-white/10 bg-white/[0.08] text-white" : "border-white/[0.06] bg-[#0d0d0f] text-gray-200"
          } ${entry.mentions_you ? "ring-1 ring-rose-500/50" : ""}`}
        >
          {entry.text}
        </p>
        {entry.mentions_you && <span className="mt-0.5 text-[10px] text-rose-300">Mentions you</span>}
      </div>
    </li>
  );
}

function ThreadList({ entries, empty }: { entries: ThreadEntry[]; empty: string }) {
  const [filter, setFilter] = useState<Filter>("all");
  const shown = useMemo(
    () => entries.filter((entry) => filter === "all" || (filter === "people" ? isPeople(entry) : entry.kind === "move")),
    [entries, filter],
  );
  const listRef = useRef<HTMLOListElement>(null);
  const last = shown[shown.length - 1]?.id;
  // Keep the newest in view as messages arrive, like any chat.
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [last]);

  return (
    <div>
      <div className="mb-3 flex gap-1" role="tablist" aria-label="Show">
        {FILTERS.map(([key, label]) => (
          <button
            key={key}
            role="tab"
            aria-selected={filter === key}
            onClick={() => setFilter(key)}
            className={`rounded-full px-2.5 py-1 text-[11px] transition-colors ${
              filter === key ? "bg-white text-black" : "border border-white/10 text-gray-300 hover:border-white/25"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <p className="py-6 text-center text-[12px] text-gray-500">{filter === "all" ? empty : "Nothing here yet."}</p>
      ) : (
        <ol ref={listRef} className="max-h-[440px] space-y-3 overflow-y-auto pr-1" aria-live="polite">
          {shown.map((entry) => (
            <Entry key={entry.id} entry={entry} />
          ))}
        </ol>
      )}
    </div>
  );
}

function Composer({
  teammates,
  selfId,
  creatorName,
  onSend,
}: {
  teammates: Teammate[];
  selfId: string | null;
  /** When set, the message can go to the creator too. */
  creatorName: string | null;
  onSend: (body: string, audience: ThreadAudience) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [audience, setAudience] = useState<ThreadAudience>("team");
  const [cursor, setCursor] = useState(0);
  const [picked, setPicked] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  const query = teammates.length > 1 ? mentionQuery(text, cursor) : null;
  const matches = query ? mentionMatches(query.query, teammates, selfId ?? undefined) : [];
  const picking = matches.length > 0;

  function choose(mate: Teammate) {
    if (!query) return;
    const next = insertMention(text, query.start, cursor, mate.name);
    setText(next.text);
    setCursor(next.cursor);
    setPicked(0);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(next.cursor, next.cursor);
    });
  }

  async function send() {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    try {
      await onSend(body, creatorName ? audience : "team");
      setText("");
      setCursor(0);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (picking) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setPicked((i) => (i + (event.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        choose(matches[Math.min(picked, matches.length - 1)]!);
        return;
      }
      if (event.key === "Escape") {
        setCursor(-1);
        return;
      }
    }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void send();
    }
  }

  return (
    <div className="mt-4 border-t border-white/[0.06] pt-4">
      {creatorName && (
        <div className="mb-2 flex gap-1" role="radiogroup" aria-label="Who sees this message">
          {(
            [
              ["team", "Team only"],
              ["creator", `Team + ${creatorName}`],
            ] as Array<[ThreadAudience, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              role="radio"
              aria-checked={audience === key}
              onClick={() => setAudience(key)}
              className={`inline-flex max-w-full items-center gap-1 truncate rounded-full px-2.5 py-1 text-[11px] transition-colors ${
                audience === key ? "bg-white text-black" : "border border-white/10 text-gray-300 hover:border-white/25"
              }`}
            >
              {key === "team" && <Lock className="h-3 w-3" aria-hidden />}
              {label}
            </button>
          ))}
        </div>
      )}
      <div className="relative">
        {picking && (
          <ul className="absolute bottom-full left-0 z-20 mb-1 w-full overflow-hidden rounded-xl border border-white/10 bg-[#17171a] py-1 shadow-xl" role="listbox" aria-label="Mention a teammate">
            {matches.map((mate, index) => (
              <li key={mate.id} role="option" aria-selected={index === picked}>
                <button
                  type="button"
                  onMouseDown={(event) => {
                    event.preventDefault();
                    choose(mate);
                  }}
                  className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[13px] ${index === picked ? "bg-white/[0.08] text-white" : "text-gray-300"}`}
                >
                  <span className="truncate">{mate.name}</span>
                  <span className="shrink-0 text-[11px] text-gray-500">{mate.role}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <label htmlFor="thread-message" className="sr-only">
          Message
        </label>
        <textarea
          id="thread-message"
          ref={box}
          rows={3}
          maxLength={MESSAGE_MAX}
          className={`${inputClass} resize-none`}
          placeholder={teammates.length > 1 ? "Write to your team. Type @ to mention someone." : "Write a message."}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setCursor(event.target.selectionStart ?? event.target.value.length);
            setPicked(0);
          }}
          onSelect={(event) => setCursor(event.currentTarget.selectionStart ?? 0)}
          onKeyDown={onKeyDown}
        />
      </div>
      {error && <p className="mt-2 text-[12px] text-red-300">{error}</p>}
      <div className="mt-2 flex items-center justify-between gap-2">
        <p className="flex items-center gap-1 text-[11px] text-gray-500">
          {teammates.length > 1 && (
            <>
              <AtSign className="h-3 w-3" aria-hidden /> notifies them ·
            </>
          )}{" "}
          Ctrl+Enter sends
        </p>
        <button className={`${primaryButtonClass} h-9`} disabled={!text.trim() || sending} onClick={() => void send()}>
          <Send className="h-3.5 w-3.5" aria-hidden /> {sending ? "Sending…" : "Send"}
        </button>
      </div>
    </div>
  );
}

interface BrandThreadData {
  entries: ThreadEntry[];
  teammates: Teammate[];
  you: { id: string; can_post: boolean };
  creator: { name: string } | null;
}

/** The brand's side: the whole team, the creator, the client and the agents. */
export function CampaignThread({ campaignId }: { campaignId: string }) {
  const live = useLiveData<BrandThreadData>(`/api/campaigns/${campaignId}/thread`, () => 15_000);
  const data = live.data;
  const people = data?.entries.filter((entry) => entry.kind === "message").length ?? 0;
  return (
    <section id="thread" className="scroll-mt-24">
      <Panel
        title={
          <span className="inline-flex items-center gap-2">
            <MessageSquareText className="h-4 w-4 text-gray-300" aria-hidden /> Thread
          </span>
        }
        description={
          data?.creator
            ? `Your team, ${data.creator.name}, the client's notes and the agents, in one place.`
            : "Your team, the client's notes and the agents, in one place."
        }
      >
        {live.error && !data && <Notice tone="error">{live.error}</Notice>}
        {!data ? (
          <p className="text-[12px] text-gray-500">Loading…</p>
        ) : (
          <>
            <ThreadList
              entries={data.entries}
              empty="No messages yet. Start the conversation: plan with your team, or write to the creator once one is hired."
            />
            {data.you.can_post ? (
              <Composer
                teammates={data.teammates}
                selfId={data.you.id}
                creatorName={data.creator?.name ?? null}
                onSend={async (body, audience) => {
                  await postJson(`/api/campaigns/${campaignId}/thread`, { body, audience });
                  live.refresh();
                }}
              />
            ) : (
              <p className="mt-4 border-t border-white/[0.06] pt-3 text-[12px] text-gray-500">As a viewer you can read the thread. Ask an admin if you need to post.</p>
            )}
            {people === 0 && data.teammates.length === 1 && (
              <p className="mt-3 text-[11px] text-gray-500">Invite teammates from Enterprise &gt; Team to plan here together.</p>
            )}
          </>
        )}
      </Panel>
    </section>
  );
}

/** The creator's side: what the brand's team wrote to them, the agents' moves, and their own messages. */
export function CreatorThread({ campaignId, events, closed, onSent }: { campaignId: string; events: EventRow[]; closed: boolean; onSent: () => void }) {
  const entries = useMemo(() => mergeThread(events.map((row) => eventEntry(row, "", "creator"))), [events]);
  return (
    <section id="thread" className="scroll-mt-24">
      <Panel
        title={
          <span className="inline-flex items-center gap-2">
            <MessageSquareText className="h-4 w-4 text-gray-300" aria-hidden /> Messages
          </span>
        }
        description="Talk to the brand's team here. They're notified when you write."
      >
        <ThreadList entries={entries} empty="No messages yet. Questions about the brief? Ask the brand's team here." />
        {closed ? (
          <p className="mt-4 border-t border-white/[0.06] pt-3 text-[12px] text-gray-500">This job is closed, so messages are too.</p>
        ) : (
          <Composer
            teammates={[]}
            selfId={null}
            creatorName={null}
            onSend={async (body) => {
              await postJson(`/api/creator/jobs/${campaignId}`, { action: "message", body });
              onSent();
            }}
          />
        )}
      </Panel>
    </section>
  );
}
