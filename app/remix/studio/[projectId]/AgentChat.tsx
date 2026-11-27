"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { friendlyFailure } from "@/lib/remix/friendlyFailure";
import Dots from "./Dots";
import { remixFetch } from "@/lib/remix/clientApi";
import type { QualityTier } from "@/lib/remix/modelCatalog";
import { AUTO_SPEND_DEFAULT } from "@/lib/remix/agentChatRules";
import type { ActionCard } from "@/lib/remix/studioAgentRules";
import { toolOutputFor, type ToolCanvasOutput } from "@/lib/remix/toolOutputRules";
import { openToolResult } from "./ToolKit";
import { TERMINAL_JOB_STATUSES, type Job } from "./types";
import { ONE_AT_A_TIME_MESSAGE, WAITS_FOR_RUNNING } from "@/lib/remix/jobLockRules";
import Hint from "./Hint";
import { readLeftOut } from "./referenceSelection";

type Sees = { referenceImages: number; result: "image" | "frames" | "none"; notSeen: number };
type Message = { role: "user" | "assistant"; content: string; actions?: ActionCard[] };
type CardState = { busy?: boolean; done?: string; error?: string; output?: ToolCanvasOutput | null };

/** **bold** shown as bold (the agent writes light markdown); everything else as plain text. */
function richText(text: string) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? <strong key={i} className="font-semibold text-white">{part.slice(2, -2)}</strong> : part.replace(/\*\*/g, ""),
  );
}

/** What the agent is doing while it thinks (it takes up to a minute at full intelligence). */
const THINKING_STEPS = [
  "Looking at your files…",
  "Understanding what you want…",
  "Planning the shot…",
  "Choosing what to keep…",
  "Working out the price…",
  "Almost there…",
];
const STEP_MS = 8000;

/** The conversation, kept per project in this browser. */
const CHAT_KEY_PREFIX = "kaizora_remix_chat_";
const MAX_SAVED_MESSAGES = 40;
const LEFT_MID_ANSWER = "You left the page while I was answering, so that answer was lost. Anything I started is on the canvas; if nothing is, send it again.";
type SavedChat = { messages: Message[]; cards?: Record<string, CardState>; started?: string[]; reported?: string[] };


/** Asks the agent from anywhere on the page (the studio's main box sends here). */
export const AGENT_ASK_EVENT = "kaizora-agent-ask";
/**
 * Sent by itself once the remake of a Decision Layer clip whose lips were off is made: the request that fixed
 * Charles's clip (2026-11-22: "the lip sync was fixed with the fix lip sync button … Fix the lip sync of my
 * video: … Redraw the mouths to follow the video's own sound and keep everything else"). A remake has its own
 * timing, so the lips are redrawn on the new video with the lip sync tool.
 */
export const LIP_SYNC_AFTER_REMAKE =
  "Fix the lip sync of the new video: the lips must follow the voice. Redraw the mouths to follow the video's own sound and keep everything else.";
/** Folds the agent's thread down to its one-line bar, so the canvas shows (a click on the canvas sends it). */
export const AGENT_HIDE_EVENT = "kaizora-agent-hide";
/** A message that could not be sent goes back into the prompt bar, so nothing is lost. */
export const AGENT_RESTORE_EVENT = "kaizora-agent-restore";

type Props = {
  projectId: string;
  userId: string;
  versionId: string | null;
  /** The project's current job, so the agent can report back when one it started ends. */
  job: Job | null;
  /** A generation started from a card: the canvas follows it like one started from the panel. */
  onJobStarted: (job: Job) => void;
  /** The assistant changed the project (a crop, stills, a name, a paid tool): reload what's shown. */
  onChanged: () => void;
  /** A paid tool is still running on the server (a lip sync takes minutes): the canvas looks for its version. */
  onToolRunning?: () => void;
  /** A Decision Layer hand-off whose lips were off: once its remake is made, the lip sync tool runs on it. */
  syncAfterRemake?: boolean;
  /** The remake is held back while its lips are fixed (true), or shown after all because the lip sync didn't start (false). */
  onLipsPending?: (pending: boolean) => void;
  /** The panel opened or closed, so the studio can make room for it. */
  onOpenChange?: (open: boolean) => void;
  /** The Budget / Standard / Premium switch next to the prompt. */
  quality?: QualityTier;
  /** Type / Shape / Length set by hand under the prompt (unset = Auto). */
  prefs?: { type?: "image" | "video"; aspectRatio?: string; duration?: number; sound?: "original" | "new"; voice?: "studio" | "model" };
};

/**
 * The Remix assistant: tell it what to make and it does the work. It sets up
 * the plan from the files and prices it on a card, runs free follow-ups
 * itself, and prices paid tools on cards too. The creator's click on a card
 * is the only thing that spends, at the exact price shown.
 */
export default function AgentChat({ projectId, versionId, job, onJobStarted, onChanged, onToolRunning, syncAfterRemake, onLipsPending, onOpenChange, quality, prefs }: Props) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    onOpenChange?.(open);
  }, [open, onOpenChange]);
  // Charles 2026-11-12: "I'm having trouble getting back to the canvas with the chat box fully open."
  useEffect(() => {
    const hide = () => setOpen(false);
    window.addEventListener(AGENT_HIDE_EVENT, hide);
    return () => window.removeEventListener(AGENT_HIDE_EVENT, hide);
  }, []);
  const [credits, setCredits] = useState<number | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [cards, setCards] = useState<Record<string, CardState>>({});
  const [busy, setBusy] = useState(false);
  // One generation at a time (Charles 2026-11-23): a plan's card waits while one is being made.
  const generating = Boolean(job && !TERMINAL_JOB_STATUSES.has(job.status));
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => setStep((i) => Math.min(i + 1, THINKING_STEPS.length - 1)), STEP_MS);
    return () => {
      clearInterval(timer);
      setStep(0);
    };
  }, [busy]);
  const [error, setError] = useState<string | null>(null);
  const [sees, setSees] = useState<Sees | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const endpoint = `/api/remix/projects/${projectId}/agent`;
  // Jobs the agent started (itself or from a card), and those already reported back on.
  const started = useRef(new Set<string>());
  const reported = useRef(new Set<string>());

  // The conversation stays with the project (Charles 2026-11-18: "if I'm remixing and I go to a different
  // page the remix page resets when I return"): restored when the studio opens it again.
  const chatKey = `${CHAT_KEY_PREFIX}${projectId}`;
  const restored = useRef(false);
  useEffect(() => {
    restored.current = false;
    try {
      const saved = JSON.parse(window.localStorage.getItem(chatKey) ?? "null") as SavedChat | null;
      if (saved && Array.isArray(saved.messages) && saved.messages.length) {
        const msgs = saved.messages;
        // Left while the agent was answering: the answer was lost with the page, so say so.
        const unanswered = msgs[msgs.length - 1]?.role === "user";
        setMessages(unanswered ? [...msgs, { role: "assistant", content: LEFT_MID_ANSWER }] : msgs);
        setCards(saved.cards ?? {});
        for (const id of saved.started ?? []) started.current.add(id);
        for (const id of saved.reported ?? []) reported.current.add(id);
      }
    } catch {}
    restored.current = true;
  }, [chatKey]);
  useEffect(() => {
    if (!restored.current) return;
    try {
      if (!messages.length) return;
      const saved: SavedChat = {
        messages: messages.slice(-MAX_SAVED_MESSAGES),
        cards: Object.fromEntries(Object.entries(cards).filter(([, c]) => !c.busy)),
        started: [...started.current].slice(-20),
        reported: [...reported.current].slice(-20),
      };
      window.localStorage.setItem(chatKey, JSON.stringify(saved));
    } catch {}
  }, [messages, cards, chatKey]);
  function follow(j: Job) {
    started.current.add(j.id);
    onJobStarted(j);
  }

  // A remake whose lips will be redrawn once its version is open (syncAfterRemake).
  const syncPending = useRef<string | null>(null);
  // The agent finishes the job: when a generation it started ends, it says what came out.
  useEffect(() => {
    if (!job || !started.current.has(job.id) || reported.current.has(job.id)) return;
    if (!["done", "failed", "cancelled"].includes(job.status)) return;
    reported.current.add(job.id);
    // The remake of a clip whose lips were off: its lips are redrawn next, once (the new version opens first),
    // and the creator sees one finished video (handOffSyncRules.ts, Charles 2026-11-26).
    let willSync = false;
    if (job.status === "done" && syncAfterRemake) {
      try {
        willSync = !window.localStorage.getItem(`kaizora_remix_synced_${projectId}`);
      } catch {
        willSync = true;
      }
      if (willSync) syncPending.current = job.id;
    }
    const text = willSync
      ? "The video is made. Now I'm fixing its lip sync, so the mouths follow the voice: the finished video opens here in a few minutes."
      : job.status === "done"
        ? `Done — it's on the canvas. ${job.charged_credits} credits charged${job.auto_retries_used ? ` (including ${job.auto_retries_used} automatic fix${job.auto_retries_used === 1 ? "" : "es"})` : ""}${job.reserved_credits > job.charged_credits ? `; ${job.reserved_credits - job.charged_credits} came back` : ""}. ${job.status_detail && job.status_detail !== "Ready" ? job.status_detail + ". " : ""}Other shapes, the poster and frames are being made now. Tell me what to change next.`
        : job.status === "cancelled"
          ? "Stopped. Your credits were refunded. Tell me what to change and I'll make it again."
          : `${friendlyFailure(job.status_detail)} Credits refunded. Want me to try again differently?`;
    setMessages((m) => [...m, { role: "assistant", content: text }]);
    // A finished result is shown, not covered: the thread folds to its one-line bar ("Done — it's on the canvas…").
    setOpen(job.status !== "done");
    window.dispatchEvent(new Event("credits-updated"));
    if (willSync) onLipsPending?.(true);
  }, [job]); // eslint-disable-line react-hooks/exhaustive-deps

  // The new version is open on the canvas: ask for its lip sync.
  useEffect(() => {
    if (!syncPending.current || !versionId || busy) return;
    try {
      window.localStorage.setItem(`kaizora_remix_synced_${projectId}`, syncPending.current);
    } catch {
      /* asked once this visit */
    }
    syncPending.current = null;
    void send(LIP_SYNC_AFTER_REMAKE).then((res) => {
      // Running or done: the fixed copy takes the remake's place. Not started (no credits, a card to press, an
      // error): the remake shows after all, with the agent's card.
      const lips = res?.actions?.find((a) => a.kind === "tool" && a.tool === "lip_sync");
      if (!lips?.auto || lips.auto.status === "failed") onLipsPending?.(false);
    });
  }, [versionId, busy]); // eslint-disable-line react-hooks/exhaustive-deps
  // Automatic, no setting: the server runs each request by itself up to AUTO_SPEND_DEFAULT credits;
  // a bigger one (a set of ads) or one above the balance waits for a click on its card.

  useEffect(() => {
    if (!open || credits !== null) return;
    remixFetch<{ credits: number }>(endpoint)
      .then((r) => setCredits(r.credits))
      .catch(() => setCredits(null));
  }, [open, credits, endpoint]);

  // The studio's main box asks through here: open the panel and send.
  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  });
  useEffect(() => {
    const onAsk = (e: Event) => {
      const text = (e as CustomEvent<string>).detail;
      if (typeof text !== "string" || !text.trim()) return;
      setOpen(true);
      void sendRef.current(text);
    };
    window.addEventListener(AGENT_ASK_EVENT, onAsk);
    return () => window.removeEventListener(AGENT_ASK_EVENT, onAsk);
  }, []);

  // Esc tucks the thread away.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: "smooth" });
  }, [messages, busy, open, cards]);

  async function send(textArg: string): Promise<{ actions?: ActionCard[] } | null> {
    const text = textArg.trim();
    if (!text || busy) return null;
    const next: Message[] = [...messages, { role: "user", content: text }];
    setMessages(next);
    setBusy(true);
    setError(null);
    try {
      const res = await remixFetch<{ reply: string; actions?: ActionCard[]; changed?: boolean; job?: Job | null; sees: Sees }>(endpoint, {
        // The model gets the words; cards stay on this page.
        body: {
          messages: next.map(({ role, content }) => ({ role, content })),
          ...(versionId ? { versionId } : {}),
          ...(quality ? { quality } : {}),
          ...(prefs && Object.values(prefs).some((v) => v !== undefined) ? { prefs } : {}),
          // The elements the creator left out of this generation (the eye on each element).
          ...(readLeftOut(projectId).length ? { excludeReferenceIds: readLeftOut(projectId) } : {}),
        },
      });
      setMessages([...next, { role: "assistant", content: res.reply, actions: res.actions ?? [] }]);
      setSees(res.sees);
      // Started by the agent itself (within the limit): the canvas follows it, the balance moves.
      if (res.job) follow(res.job);
      if (res.job || res.actions?.some((a) => a.auto && a.auto.status !== "failed")) window.dispatchEvent(new Event("credits-updated"));
      if (res.changed) onChanged();
      if (res.actions?.some((a) => a.kind === "tool" && a.auto?.status === "started")) onToolRunning?.();
      // A tool the agent ran (or found already made) opens at once: its new version, or on the canvas
      // (Charles 2026-11-16: "I didn't know something had came back").
      const made = [...(res.actions ?? [])].reverse().find((a) => a.kind === "tool" && a.auto?.status === "done" && a.output);
      if (made?.kind === "tool") openToolResult(made.output?.versionId, made.output);
      return res;
    } catch (err) {
      setError(err instanceof Error ? err.message : "The agent could not answer.");
      // Keep the message so it can be sent again.
      setMessages(messages);
      window.dispatchEvent(new CustomEvent(AGENT_RESTORE_EVENT, { detail: text }));
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function confirm(card: ActionCard) {
    setCards((c) => ({ ...c, [card.id]: { busy: true } }));
    try {
      if (card.kind === "generate") {
        const res = await remixFetch<{ job: Job }>(`${endpoint}/confirm`, {
          body: { kind: "generate", plan_id: card.planId, expected_credits: card.credits, parent_version_id: card.parentVersionId },
        });
        follow(res.job);
        setCards((c) => ({ ...c, [card.id]: { done: "Started — watch the canvas." } }));
      } else {
        const res = await remixFetch<{ result: unknown }>(`${endpoint}/confirm`, { body: { kind: "tool", tool: card.tool, args: card.args, expected_credits: card.credits } });
        // Still running on the server (a lip sync takes minutes): it shows on the canvas when it's done.
        const running = (res.result as { running?: unknown; note?: unknown } | null) ?? null;
        if (running?.running === true) {
          setCards((c) => ({ ...c, [card.id]: { done: typeof running.note === "string" ? running.note : "Running: it appears on the canvas when it's done." } }));
          onToolRunning?.();
          window.dispatchEvent(new Event("credits-updated"));
          return;
        }
        const output = toolOutputFor(card.tool, res.result);
        const done = output?.versionId ? "Done — it's a new version, open on the canvas." : output ? "Done — it's on the canvas." : "Done — the files are in the result's Tools menu.";
        setCards((c) => ({ ...c, [card.id]: { done, output } }));
        onChanged();
        openToolResult(output?.versionId, output);
      }
      window.dispatchEvent(new Event("credits-updated"));
    } catch (err) {
      setCards((c) => ({ ...c, [card.id]: { error: err instanceof Error ? err.message : "It didn't start." } }));
    }
  }

  const saw = sees
    ? `It saw ${sees.referenceImages} reference image${sees.referenceImages === 1 ? "" : "s"}${
        sees.result === "image" ? " and the selected result" : sees.result === "frames" ? " and 3 frames of the selected video (no sound)" : ""
      }${sees.notSeen ? `; ${sees.notSeen} other reference${sees.notSeen === 1 ? "" : "s"} by their analysis only` : ""}.`
    : null;
  const last = [...messages].reverse().find((m) => m.role === "assistant");

  // No separate panel: the agent answers in a thread that floats just above the prompt bar,
  // so the creator types in one place and watches the agent work.
  if (!open) {
    if (!messages.length && !busy) return null;
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open the Kaizora Agent"
        data-thread-line
        className="mx-auto mb-2 flex flex-shrink-0 max-w-[920px] w-full items-center gap-2 h-9 px-3 rounded-lg bg-[#1a1a1d] border border-white/10 text-left text-[12px] text-gray-300 hover:border-white/20 transition-colors duration-200"
      >
        <span className="w-1.5 h-1.5 flex-shrink-0 rounded-full bg-emerald-400" aria-hidden />
        <span className="flex-shrink-0 font-semibold text-white">Kaizora Agent</span>
        <span className="min-w-0 truncate text-gray-400">{busy ? THINKING_STEPS[step] : last ? last.content.replace(/\*\*/g, "") : ""}</span>
      </button>
    );
  }

  return (
    <section
      aria-label="Kaizora Agent"
      data-thread
      // When the bar under it needs the room, the thread is what gets shorter (the dock in page.tsx).
      className="kz-rise mx-auto mb-2 flex min-h-0 w-full max-w-[920px] flex-col rounded-xl bg-[#151517] border border-white/10 overflow-hidden"
    >
      <header className="flex flex-shrink-0 items-center gap-2 px-4 h-10 border-b border-white/[0.05]">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" aria-hidden />
        <h2 className="text-[12px] font-semibold text-white">Kaizora Agent</h2>
        <Hint label="About the agent">
          Tell it what you want and it does it from your files: plans, generates, fixes and finishes. It runs by itself; a request over
          {" "}{AUTO_SPEND_DEFAULT} credits (a big set) or above your balance waits for your click on a card with the price. Unused credits come back. It is AI: check the result.
          {saw ? ` ${saw}` : ""}
        </Hint>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Hide the agent and show the canvas"
          className="ml-auto flex items-center gap-1 h-7 px-2.5 rounded-lg border border-white/10 text-[12px] text-gray-200 hover:text-white hover:border-white/25 transition-colors duration-200"
        >
          Show canvas <ChevronDown className="w-3.5 h-3.5" aria-hidden />
        </button>
      </header>

      <div ref={list} className="max-h-[min(28vh,300px)] min-h-0 overflow-y-auto px-4 py-3 space-y-3" aria-live="polite" data-lenis-prevent>
        {messages.map((m, i) => (
          <div key={i} className="space-y-2">
            <div className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
              <div
                className={`max-w-[85%] text-[13px] leading-relaxed whitespace-pre-wrap rounded-2xl ${
                  m.role === "user" ? "px-3 py-2 bg-white/[0.07] text-white rounded-lg" : "py-1 text-gray-100"
                }`}
              >
                {richText(m.content)}
              </div>
            </div>
            {m.actions?.map((card) => {
              const state = cards[card.id] ?? {};
              const price =
                card.kind === "generate" && card.credits > card.minimum ? `up to ${card.credits} credits` : `${card.credits} credits`;
              return (
                <div key={card.id} className="rounded-lg bg-[#1c1c1f] border border-white/10 p-3.5 space-y-2.5">
                  <p className="text-[10px] uppercase tracking-[0.18em] text-gray-400">{card.kind === "generate" ? (card.parentVersionId ? "New version" : "Ready to make") : "Tool"}</p>
                  <p className="text-sm font-medium text-white">{card.summary}</p>
                  {card.kind === "generate" && card.warnings.length > 0 && (
                    <Hint label="Notes about this plan">
                      {card.warnings.map((w) => (
                        <span key={w} className="block">{w}</span>
                      ))}
                    </Hint>
                  )}
                  {card.auto && card.auto.status !== "failed" ? (
                    <p className="flex items-center gap-1.5 text-[11px] text-emerald-300">
                      <Check className="w-3.5 h-3.5" /> {card.auto.note}
                    </p>
                  ) : state.done ? (
                    <p className="flex items-center gap-1.5 text-[11px] text-emerald-300">
                      <Check className="w-3.5 h-3.5" /> {state.done}
                    </p>
                  ) : (
                    <>
                      {/* Why it waits (Charles 2026-11-21: "I was confused about the additional confirm credits
                          button and flow"): this button is the one approval, not a second step. */}
                      <p className="text-[11px] leading-relaxed text-gray-400">
                        {card.kind === "generate" && generating
                          ? WAITS_FOR_RUNNING
                          : card.auto?.status === "failed"
                            ? <>Press to start: you&apos;re charged {price}, nothing else.</>
                            : <>More than the {AUTO_SPEND_DEFAULT} credits the agent spends on its own, so it waits for you. Press to start: you&apos;re charged {price}, nothing else.</>}
                      </p>
                      <button
                        type="button"
                        onClick={() => void confirm(card)}
                        disabled={state.busy || (card.kind === "generate" && generating)}
                        className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white disabled:opacity-50 transition-colors duration-200"
                      >
                        {state.busy && <Dots />}
                        {card.kind === "generate" ? "Generate" : "Start"} · {price}
                      </button>
                    </>
                  )}
                  {(() => {
                    // What the tool made can be opened again from its card.
                    const output = card.kind === "tool" ? (state.output ?? (card.auto?.status === "done" ? card.output : null)) : null;
                    return output ? (
                      <button
                        type="button"
                        onClick={() => openToolResult(output.versionId, output)}
                        className="text-[11px] font-medium text-emerald-300 underline underline-offset-2 hover:text-emerald-200"
                      >
                        {output.versionId ? "Open the new version" : `Show ${output.label.toLowerCase()} on the canvas`}
                      </button>
                    ) : null;
                  })()}
                  {/* Held back only because one was being made: the line above says so while it is, and after it's done there is nothing to warn about. */}
                  {card.auto?.status === "failed" && card.auto.note !== ONE_AT_A_TIME_MESSAGE && !state.done && <p className="text-[11px] text-yellow-300">{card.auto.note}</p>}
                  {state.error && <p role="alert" className="text-[11px] text-red-300">{state.error}</p>}
                </div>
              );
            })}
          </div>
        ))}
        {busy && (
          <p className="flex items-center gap-2 text-[13px] text-gray-300">
            <span className="w-1.5 h-1.5 rounded-full bg-rose-400 motion-safe:animate-pulse" aria-hidden />
            {THINKING_STEPS[step]}
          </p>
        )}
        {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
      </div>
    </section>
  );
}
