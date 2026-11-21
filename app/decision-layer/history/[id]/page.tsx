"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, ArrowLeftRight, Plus, RotateCcw } from "lucide-react";
import type { DecisionLayerHistoryDetail, DecisionLayerHistoryEntry } from "@/lib/decisionLayerHistory";
import type { Evaluation } from "@/lib/decisionLayerEvaluation";
import { errorMessage, formatEntryDate, historyFetch } from "@/app/components/decision-layer/historyClient";
import {
  AgentPanel,
  AgentPill,
  DecisionDetails,
  DecisionSummary,
  MediaPlaceholder,
  Page,
  PrimaryButton,
  SecondaryButton,
  type Message,
} from "@/app/decision-layer/DecisionResults";

/**
 * One past decision, opened in full, in the same look as a fresh one (Charles 2026-11-19: "when you open
 * past decisions need to be updated"): the decision, the fix plan and moments, the pricing, the
 * readiness web and the road to ready, and the agent to talk it through with. History keeps the
 * findings, not the file, so the file's place says so and "Analyze it again" starts a new decision.
 */
export default function DecisionLayerHistoryEntryPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const id = params?.id;

  // Stamped with the id it was loaded for, so "still loading" is derived from holding the wrong entry.
  const [loaded, setLoaded] = useState<{
    id: string;
    entry: DecisionLayerHistoryDetail | null;
    previous: DecisionLayerHistoryEntry | null;
    error: string;
  } | null>(null);
  const [thread, setThread] = useState<Message[]>([]);
  const [typing, setTyping] = useState(false);

  useEffect(() => {
    if (!id) return;
    let active = true;
    historyFetch<{ entry: DecisionLayerHistoryDetail }>(`/api/decision-layer/history/${id}`)
      .then(async ({ entry }) => {
        // The run before this one on the same piece of work is the comparison a creator almost always
        // wants, so it is offered without going back to pick two cards.
        const query = new URLSearchParams({ q: entry.content_name, media: entry.media_type, before: entry.created_at, limit: "1" });
        let previous: DecisionLayerHistoryEntry | null = null;
        try {
          const { entries } = await historyFetch<{ entries: DecisionLayerHistoryEntry[] }>(`/api/decision-layer/history?${query}`);
          previous = entries[0] ?? null;
        } catch {
          // A missing "compare with the previous run" link is not worth an error over the decision itself.
        }
        if (active) {
          setLoaded({ id, entry, previous, error: "" });
          setThread([]);
        }
      })
      .catch((e) => {
        if (active) setLoaded({ id, entry: null, previous: null, error: errorMessage(e) });
      });
    return () => {
      active = false;
    };
  }, [id]);

  const loading = !id || loaded?.id !== id;
  const entry = loading ? null : loaded.entry;
  const previous = loading ? null : loaded.previous;
  const error = loading ? "" : loaded.error;

  // Older entries can lack a title or verdict in the payload: the row's own columns fill them in.
  const evaluation: Evaluation | null = entry
    ? ({
        ...entry.evaluation,
        title: entry.evaluation?.title || entry.headline || entry.content_name,
        decision: entry.evaluation?.decision || entry.decision || "no",
      } as Evaluation)
    : null;

  /** Ask the agent about this decision (the same agent as after a fresh analysis; nothing is charged). */
  async function ask(text: string) {
    if (!entry || !evaluation || typing) return;
    const mine: Message = { role: "user", content: text };
    const history = [...thread, mine];
    setThread(history);
    setTyping(true);
    try {
      const res = await fetch("/api/decision-layer/agent-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: history,
          phase: "companion",
          hasUploadedFiles: false,
          hasEvaluation: true,
          evaluation,
          creatorContext: entry.creator_context ?? {},
          streaming: true,
        }),
      });
      if (res.headers.get("X-Kaizora-Stream") === "1" && res.body) {
        setThread((t) => [...t, { role: "agent", content: "" }]);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let full = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          full += decoder.decode(value, { stream: true });
          setThread((t) => [...t.slice(0, -1), { role: "agent", content: full }]);
        }
      } else {
        const data = (await res.json()) as { success?: boolean; message?: string };
        setThread((t) => [...t, { role: "agent", content: data.success && data.message ? data.message : "I couldn't answer that just now. Try asking again." }]);
      }
    } catch {
      setThread((t) => [...t, { role: "agent", content: "I couldn't answer that just now. Try asking again." }]);
    } finally {
      setTyping(false);
    }
  }

  return (
    <Page>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Link href="/decision-layer/history" className="inline-flex items-center gap-1.5 text-[12px] text-gray-400 hover:text-white transition-colors">
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Past decisions
          </Link>
          {entry && <AgentPill text={`decided ${formatEntryDate(entry.created_at)} · talk it through with the agent`} />}
        </div>
        <Link
          href="/decision-layer"
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/10 px-3 text-[12px] text-gray-200 hover:border-white/25 hover:text-white transition-colors"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden /> New decision
        </Link>
      </div>

      {error && <div className="mt-6 rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-[12px] text-rose-200">{error}</div>}

      {loading && (
        <div className="mt-6 grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="h-[420px] animate-pulse rounded-2xl border border-white/6 bg-[#111113]/85" />
          <div className="h-[420px] animate-pulse rounded-2xl border border-white/6 bg-[#111113]/85" />
        </div>
      )}

      {entry && evaluation && !loading && (
        <>
          <div className="mt-6 grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
            <DecisionSummary
              evaluation={evaluation}
              media={
                <MediaPlaceholder
                  kind={entry.media_type}
                  name={entry.content_name}
                  note="Past decisions keep what the agent found, not the file. To fix it in the Remix Studio, analyze it again with the file."
                />
              }
              caption={entry.file_names.length > 0 ? entry.file_names.join(" · ") : entry.content_name}
              actions={
                <>
                  <PrimaryButton onClick={() => router.push("/decision-layer")} icon={<RotateCcw className="h-4 w-4" aria-hidden />}>
                    Analyze it again
                  </PrimaryButton>
                  {previous && (
                    <SecondaryButton onClick={() => router.push(`/decision-layer/history/compare?a=${previous.id}&b=${entry.id}`)}>
                      <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden /> Compare with {formatEntryDate(previous.created_at)}
                    </SecondaryButton>
                  )}
                  <SecondaryButton onClick={() => router.push("/decision-layer/history")}>All decisions</SecondaryButton>
                </>
              }
            />
            <AgentPanel
              thread={thread}
              typing={typing}
              chips={[]}
              onChip={() => undefined}
              onSend={(t) => void ask(t)}
              renderText={(t) => t}
              emptyHint="Ask the agent about this decision: why it scored this way, what to fix first, or how to price it. Type it, or tap the mic and say it."
            />
          </div>
          <div className="mt-5">
            <DecisionDetails evaluation={evaluation} mediaKind={entry.media_type} />
          </div>
        </>
      )}
    </Page>
  );
}
