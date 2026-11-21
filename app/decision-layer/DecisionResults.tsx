"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUp,
  Check,
  Clock,
  FileText,
  Film,
  History,
  Image as ImageIcon,
  Loader2,
  Mic,
  MicOff,
  Music,
  Plus,
  RotateCcw,
  Sparkles,
  Store,
  Upload,
  Volume2,
  VolumeX,
  Wand2,
} from "lucide-react";
import StudioBackdrop from "@/app/remix/studio/[projectId]/StudioBackdrop";
import { ReadinessRadar } from "@/app/components/decision-layer/EvaluationVisuals";
import { useDictation, withSpoken } from "@/app/hooks/useDictation";
import type { Evaluation } from "@/lib/decisionLayerEvaluation";

// The Decision Layer after Analyze, in the start screen's look. Charles 2026-11-19 on the first version:
// the top (verdict, numbers, actions, agent) is good; the fix plan and the moments to fix sit side by
// side; "What works, what doesn't" and "What I saw" are gone; the readiness web goes full width at the
// bottom with the road to ready at the bottom of the same card. Past decisions open in the same look
// (history/[id]), so the pieces below are shared.

export type ResultFile = { file: File; preview: string | null; type: string; role: "primary" | "supporting" };
export type Message = { role: "agent" | "user"; content: string };
export type ActionButton = { id: string; label: string; description?: string };

const KIND_ICON: Record<string, typeof Film> = { video: Film, audio: Music, image: ImageIcon };
const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
export const tone = (n: number) => (n >= 80 ? "text-emerald-300" : n >= 60 ? "text-amber-200" : "text-rose-300");
const bar = (n: number) => (n >= 80 ? "bg-emerald-400/80" : n >= 60 ? "bg-amber-300/80" : "bg-rose-400/80");

export const VERDICT: Record<string, { label: string; chip: string }> = {
  yes: { label: "Ready", chip: "border-emerald-400/40 bg-emerald-400/10 text-emerald-200" },
  "not-yet": { label: "Almost there", chip: "border-amber-300/40 bg-amber-300/10 text-amber-100" },
  no: { label: "Not yet", chip: "border-rose-500/40 bg-rose-500/10 text-rose-200" },
};

/** Readiness out of 100. */
export function readinessOf(e: Evaluation): number {
  return Math.round(e.overallReadiness ?? e.scores?.overall ?? 0);
}

/** What it's worth as it is, e.g. "$0–75", or null. */
function worthNow(e: Evaluation): string | null {
  const h = e.honestPricing;
  if (h && Number.isFinite(h.low) && h.high > 0) return `${h.currency === "USD" || !h.currency ? "$" : `${h.currency} `}${h.low}–${h.high}`;
  return e.pricingGuidance?.currentRange ?? null;
}

/** The fix plan: the exact edits, or the first steps of the roadmap when the analysis wrote none. */
function fixesOf(e: Evaluation): Array<{ edit: string; why: string; effort?: string }> {
  if (e.exactEdits?.length) return e.exactEdits;
  const steps = e.whereToStart?.steps?.length ? e.whereToStart.steps : e.coachingRoadmap?.[0]?.actions ?? [];
  return steps.map((edit) => ({ edit, why: "", effort: "Quick" }));
}

export function Page({ children }: { children: ReactNode }) {
  return (
    <div className="relative min-h-[calc(100vh-68px)] overflow-hidden bg-[#0c0c0e] text-white">
      <StudioBackdrop />
      {/* The top room clears the staging badge (fixed, top right), as on the start screen. */}
      <div className="relative z-10 mx-auto w-full max-w-6xl px-4 pt-10 pb-16 sm:pt-14">{children}</div>
    </div>
  );
}

export function AgentPill({ text }: { text: string }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-2 rounded-full border border-white/10 bg-[#151517] px-3 py-1.5 text-[12px] text-gray-300">
      <span className="relative flex h-2 w-2 shrink-0">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400/60" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
      </span>
      <span className="font-medium text-white">Kaizora Agent</span>
      <span className="truncate text-gray-400">{text}</span>
    </span>
  );
}

export function Card({ title, aside, children, className = "" }: { title?: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-white/8 bg-[#111113]/85 p-4 sm:p-5 ${className}`}>
      {title && (
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-[13px] font-medium text-white">{title}</h2>
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

/** The main file, as the creator sees it: the video, picture or sound itself. */
function MainMedia({ file, videoRef }: { file: ResultFile | undefined; videoRef?: React.RefObject<HTMLVideoElement | null> }) {
  if (!file) return null;
  const kind = file.type;
  if (file.preview && kind === "video") {
    return <video ref={videoRef} src={file.preview} controls playsInline className="max-h-[52vh] w-full rounded-xl bg-black object-contain" />;
  }
  if (file.preview && kind === "image") {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={file.preview} alt={file.file.name} className="max-h-[52vh] w-full rounded-xl bg-black object-contain" />;
  }
  if (file.preview && kind === "audio") {
    return (
      <div className="grid place-items-center gap-3 rounded-xl bg-black/40 px-4 py-8">
        <Music className="h-8 w-8 text-gray-400" aria-hidden />
        <audio src={file.preview} controls className="w-full" />
      </div>
    );
  }
  return <MediaPlaceholder kind={kind} name={file.file.name} />;
}

/**
 * The decision came back without its file (another browser, or more than a day later: keptFiles.ts).
 * The creator adds it again here, to see it and send it to the Remix Studio.
 */
function AddFileAgain({ onAdd }: { onAdd: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement | null>(null);
  return (
    <div className="grid min-h-[220px] place-items-center gap-3 rounded-xl border border-dashed border-white/15 bg-black/40 px-4 py-8 text-center">
      <Upload className="h-7 w-7 text-gray-400" aria-hidden />
      <p className="max-w-[17rem] text-[12px] leading-relaxed text-gray-400">
        The file isn&apos;t on this page any more. Add the same file again to see it here and send it to the Remix Studio.
      </p>
      <button
        type="button"
        onClick={() => input.current?.click()}
        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/15 px-3 text-[13px] text-gray-100 hover:border-white/30 hover:text-white"
      >
        <Plus className="h-3.5 w-3.5" aria-hidden /> Add the file
      </button>
      <input
        ref={input}
        type="file"
        multiple
        accept="video/*,image/*,audio/*,.pdf,.txt"
        className="hidden"
        onChange={(event) => {
          const list = Array.from(event.target.files ?? []);
          if (list.length) onAdd(list);
          event.target.value = "";
        }}
      />
    </div>
  );
}

/** Where the file would be, when it isn't here (a past decision keeps its findings, not the file). */
export function MediaPlaceholder({ kind, name, note }: { kind: string; name: string; note?: string }) {
  const Icon = KIND_ICON[kind] ?? FileText;
  return (
    <div className="grid min-h-[220px] place-items-center gap-2 rounded-xl bg-black/40 px-4 py-10 text-center text-gray-300">
      <Icon className="h-8 w-8" aria-hidden />
      <span className="max-w-full truncate text-[12px]">{name}</span>
      {note && <span className="max-w-[16rem] text-[11px] leading-relaxed text-gray-500">{note}</span>}
    </div>
  );
}

// When each step shows as reached. A video takes one to four minutes (Charles 2026-11-19: "It should
// only take 1-4 minutes"): the reading, listening and lip sync run together, then the scoring, then the
// fix plan and the pricing together.
const STEPS = [
  { title: "Reads your files", text: "Frames, sound, words", at: 0 },
  { title: "Finds the blockers", text: "What stops it selling", at: 25_000 },
  { title: "Scores readiness", text: "Against your goal and bar", at: 70_000 },
  { title: "Plans the fix", text: "Straight into the Remix Studio", at: 110_000 },
];

/** While the analysis runs: what it's doing and the time so far, like the studio's "on it" card. */
export function DecisionProgress({ files, elapsedMs, status }: { files: ResultFile[]; elapsedMs: number; status: string | null }) {
  const main = files.find((f) => f.role === "primary") ?? files[0];
  const current = STEPS.reduce((at, s, i) => (elapsedMs >= s.at ? i : at), 0);
  return (
    <Page>
      <AgentPill text="analyzing your content" />
      <div className="mt-8 grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
        <Card>
          <MainMedia file={main} />
          <p className="mt-3 truncate text-[12px] text-gray-400">
            {files.map((f) => f.file.name).join(" · ")}
          </p>
        </Card>
        <div role="status" aria-live="polite" className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#151517] px-6 py-7">
          <style>{`@keyframes dl-shine { 0% { transform: translateX(-120%) skewX(-20deg); } 100% { transform: translateX(320%) skewX(-20deg); } }`}</style>
          <div aria-hidden className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-white/[0.04] motion-safe:[animation:dl-shine_2.8s_ease-in-out_infinite]" />
          <div className="relative space-y-5">
            <div className="space-y-1 text-center">
              <p className="text-base font-semibold">Kaizora Agent is on it</p>
              <p className="text-sm tabular-nums text-gray-200">Time so far {clock(elapsedMs)}</p>
              {status && <p className="text-[12px] text-gray-400">{status}</p>}
            </div>
            <ol className="space-y-2.5">
              {STEPS.map((s, i) => {
                const done = i < current;
                const active = i === current;
                return (
                  <li key={s.title} className="flex items-center gap-2.5 text-xs">
                    <span className={`flex h-5 w-5 items-center justify-center rounded-full ${done ? "bg-emerald-400/15 text-emerald-300" : active ? "bg-rose-500/15 text-rose-300" : "text-gray-500"}`}>
                      {done ? <Check className="h-3 w-3" /> : active ? <span className="h-1.5 w-1.5 rounded-full bg-rose-400 motion-safe:animate-pulse" /> : <span className="h-1.5 w-1.5 rounded-full bg-white/15" />}
                    </span>
                    <span className={active ? "text-white" : done ? "text-gray-300" : "text-gray-500"}>{s.title}</span>
                    <span className="ml-auto text-[11px] text-gray-500">{s.text}</span>
                  </li>
                );
              })}
            </ol>
            <p className="text-center text-[11px] text-gray-500">Pictures take under a minute; videos up to eight minutes. Stay on this page.</p>
          </div>
        </div>
      </div>
    </Page>
  );
}

/** The analysis failed: what happened, and try again or start over (no step back into the old screen). */
export function DecisionFailed({ message, onRetry, onNew }: { message: string; onRetry: () => void; onNew: () => void }) {
  return (
    <Page>
      <AgentPill text="couldn't finish this one" />
      <div className="mx-auto mt-10 max-w-md rounded-2xl border border-white/10 bg-[#151517] p-6 text-center">
        <AlertTriangle className="mx-auto h-7 w-7 text-rose-300" aria-hidden />
        <p className="mt-3 text-sm text-white">The analysis didn&apos;t finish.</p>
        <p className="mt-1 text-[12px] text-gray-400">{message}</p>
        <p className="mt-1 text-[11px] text-gray-500">No credits were taken for it.</p>
        <div className="mt-5 flex justify-center gap-2">
          <button type="button" onClick={onRetry} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-600 px-4 text-[13px] font-medium hover:bg-rose-500">
            <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Try again
          </button>
          <button type="button" onClick={onNew} className="h-9 rounded-lg border border-white/10 px-4 text-[13px] text-gray-200 hover:border-white/25 hover:text-white">
            Start over
          </button>
        </div>
      </div>
    </Page>
  );
}

export function PrimaryButton({ onClick, disabled, busy, icon, children }: { onClick: () => void; disabled?: boolean; busy?: boolean; icon?: ReactNode; children: ReactNode }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="inline-flex h-10 items-center gap-2 rounded-lg bg-rose-600 px-4 text-[13px] font-medium text-white hover:bg-rose-500 disabled:opacity-60 transition-colors"
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
}

export function SecondaryButton({ onClick, disabled, busy, title, children }: { onClick: () => void; disabled?: boolean; busy?: boolean; title?: string; children: ReactNode }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      title={title}
      className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-white/10 bg-[#151517] px-3.5 text-[13px] text-gray-200 hover:border-white/25 hover:text-white disabled:opacity-50 transition-colors"
    >
      {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

/**
 * The decision: the content, the verdict, readiness and worth, the biggest blocker, and what to do now.
 * The section Charles called good (2026-11-19), shared by a fresh decision and a past one.
 */
export function DecisionSummary({ evaluation: e, media, caption, actions }: { evaluation: Evaluation; media: ReactNode; caption: ReactNode; actions: ReactNode }) {
  const verdict = VERDICT[e.decision] ?? VERDICT.no;
  const score = readinessOf(e);
  const price = worthNow(e);
  return (
    <Card className="!p-0 h-full overflow-hidden">
      <div className="grid h-full gap-0 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="border-b border-white/6 p-4 md:border-b-0 md:border-r">
          {media}
          <p className="mt-2 truncate text-[11px] text-gray-500">{caption}</p>
        </div>
        <div className="flex flex-col gap-4 p-5">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full border px-2.5 py-1 text-[11px] font-medium ${verdict.chip}`}>{verdict.label}</span>
            {e.lipSync && (
              <span
                title={e.lipSync.reason || undefined}
                className={`rounded-full border px-2.5 py-1 text-[11px] ${e.lipSync.weak ? "border-rose-500/40 bg-rose-500/10 text-rose-200" : "border-white/10 text-gray-300"}`}
              >
                Lip sync {e.lipSync.score}{e.lipSync.weak ? " · out of sync" : ""}
              </span>
            )}
          </div>
          <div>
            <h1 className="text-xl font-semibold leading-snug tracking-tight sm:text-[24px]">{e.title}</h1>
            <p className="mt-2 text-[13px] leading-relaxed text-gray-300">{e.myRecommendation?.reasoning ?? e.worthIt?.explanation ?? e.honestAssessment}</p>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <div className="rounded-xl border border-white/8 bg-[#151517] p-3">
              <p className="text-[10px] uppercase tracking-wider text-gray-500">Readiness</p>
              <p className={`mt-1 text-2xl font-semibold tabular-nums ${tone(score)}`}>{score}<span className="text-sm text-gray-500">/100</span></p>
            </div>
            {price && (
              <div className="rounded-xl border border-white/8 bg-[#151517] p-3">
                <p className="text-[10px] uppercase tracking-wider text-gray-500">Worth now</p>
                <p className="mt-1 text-lg font-semibold tabular-nums text-white">{price}</p>
              </div>
            )}
            {e.pricingGuidance?.potentialRange && (
              <div className="rounded-xl border border-white/8 bg-[#151517] p-3">
                <p className="text-[10px] uppercase tracking-wider text-gray-500">Once fixed</p>
                <p className="mt-1 text-lg font-semibold tabular-nums text-white">{e.pricingGuidance.potentialRange}</p>
              </div>
            )}
          </div>
          {e.topPainPoint && (
            <p className="flex gap-2 rounded-xl border border-rose-500/20 bg-rose-500/[0.06] p-3 text-[12px] leading-relaxed text-rose-100">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-300" aria-hidden />
              <span><span className="font-medium text-white">Biggest blocker: </span>{e.topPainPoint}</span>
            </p>
          )}
          <div className="mt-auto flex flex-wrap gap-2">{actions}</div>
        </div>
      </div>
    </Card>
  );
}

/**
 * Below the decision: what to change and where it shows (side by side: the plan is the edits in order,
 * the moments are where each problem is seen), what it can sell for, then the readiness web, full width,
 * with the road to ready at the bottom of the same card.
 */
export function DecisionDetails({ evaluation: e, mediaKind, onSeek }: { evaluation: Evaluation; mediaKind?: string; onSeek?: (seconds: number) => void }) {
  const fixes = fixesOf(e);
  const notes = (e.frameNotes ?? []).slice(0, 8);
  const timed = mediaKind === "video" || mediaKind === "audio";
  const canSeek = Boolean(onSeek) && mediaKind === "video";
  const tiers = (e.pricingGuidance?.tiers ?? []).slice(0, 3);
  const axes = e.readinessScores ?? [];
  const road = (e.coachingRoadmap ?? []).slice(0, 3);
  const score = readinessOf(e);
  const both = fixes.length > 0 && notes.length > 0;

  return (
    <div className="space-y-5">
      {(fixes.length > 0 || notes.length > 0) && (
        <div className={`grid items-start gap-5 ${both ? "lg:grid-cols-2" : ""}`}>
          {fixes.length > 0 && (
            <Card title="The fix plan" aside={<span className="text-[11px] text-gray-500">What to change, in order · the Remix Studio works from this</span>}>
              <ol className="space-y-2">
                {fixes.map((f, i) => (
                  <li key={i} className="flex gap-3 rounded-xl border border-white/6 bg-[#151517] p-3">
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-rose-500/15 text-[11px] font-semibold tabular-nums text-rose-200">{i + 1}</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] text-white">{f.edit}</p>
                      {f.why && <p className="mt-0.5 text-[12px] leading-relaxed text-gray-400">{f.why}</p>}
                    </div>
                    {f.effort && <span className="h-fit shrink-0 rounded-full border border-white/10 px-2 py-0.5 text-[10px] text-gray-300">{f.effort}</span>}
                  </li>
                ))}
              </ol>
            </Card>
          )}
          {notes.length > 0 && (
            <Card
              title={timed ? "Moments to fix" : "Spots to fix"}
              aside={<span className="text-[11px] text-gray-500">{canSeek ? "Where each problem shows · tap one to play it" : "Where each problem shows"}</span>}
            >
              <ul className="space-y-1.5">
                {notes.map((n, i) => (
                  <li key={i}>
                    <button
                      type="button"
                      onClick={() => n.seconds !== null && onSeek?.(n.seconds)}
                      disabled={!canSeek || n.seconds === null}
                      className="flex w-full gap-3 rounded-lg px-2 py-1.5 text-left enabled:hover:bg-white/[0.04]"
                    >
                      <span className={`h-fit shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[11px] ${n.severity === "critical" ? "bg-rose-500/15 text-rose-200" : n.severity === "moderate" ? "bg-amber-300/15 text-amber-100" : "bg-white/6 text-gray-300"}`}>
                        {n.marker}
                      </span>
                      <span className="min-w-0 text-[12px] leading-relaxed text-gray-300">
                        {n.observation}
                        {n.fix && <span className="text-gray-500"> Fix: {n.fix}</span>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}

      {tiers.length > 0 && (
        <Card title="What it can sell for">
          <ul className="grid gap-2 sm:grid-cols-3">
            {tiers.map((t) => (
              <li key={t.tier} className="rounded-xl border border-white/6 bg-[#151517] p-3">
                <div className="flex items-center justify-between gap-2 text-[12px]">
                  <span className="text-gray-300">{t.tier}</span>
                  <span className="font-semibold tabular-nums text-white">{t.range}</span>
                </div>
                {t.justification && <p className="mt-1 text-[11px] leading-relaxed text-gray-500">{t.justification}</p>}
              </li>
            ))}
          </ul>
          {e.honestPricing?.reasoning && <p className="mt-3 text-[11px] leading-relaxed text-gray-500">{e.honestPricing.reasoning}</p>}
        </Card>
      )}

      {(axes.length > 0 || road.length > 0) && (
        <Card title="Readiness, axis by axis" aside={<span className={`text-[12px] font-semibold tabular-nums ${tone(score)}`}>{score}/100</span>}>
          {axes.length > 0 && (
            <div className="grid items-center gap-6 md:grid-cols-[300px_minmax(0,1fr)]">
              <div className="flex justify-center [&_svg]:max-w-full">
                <ReadinessRadar scores={axes} size={300} legend={false} />
              </div>
              <ul className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
                {axes.map((a) => (
                  <li key={a.axis}>
                    <div className="flex items-center justify-between gap-2 text-[12px]">
                      <span className="text-gray-200">{a.axis}</span>
                      <span className={`font-semibold tabular-nums ${tone(a.score)}`}>{a.score}</span>
                    </div>
                    <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/8">
                      <div className={`h-full rounded-full ${bar(a.score)}`} style={{ width: `${Math.max(2, Math.min(100, a.score))}%` }} />
                    </div>
                    {a.note && <p className="mt-1.5 text-[11px] leading-relaxed text-gray-400">{a.note}</p>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {road.length > 0 && (
            <div className={axes.length > 0 ? "mt-6 border-t border-white/6 pt-5" : ""}>
              <h3 className="text-[13px] font-medium text-white">The road to ready</h3>
              <ol className="mt-3 grid gap-3 md:grid-cols-3">
                {road.map((ph, i) => (
                  <li key={i} className="rounded-xl border border-white/6 bg-[#151517] p-3">
                    <p className="text-[10px] uppercase tracking-wider text-gray-500">Step {i + 1}</p>
                    <p className="mt-1 text-[13px] text-white">{ph.title}</p>
                    {(ph.timeframe || ph.timeEstimate) && (
                      <p className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-gray-500">
                        <Clock className="h-3 w-3" aria-hidden />
                        {ph.timeframe || ph.timeEstimate}
                      </p>
                    )}
                    <ul className="mt-2 space-y-1">
                      {(ph.actions ?? []).slice(0, 4).map((a, j) => (
                        <li key={j} className="text-[12px] leading-relaxed text-gray-400">· {a}</li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

type ResultsProps = {
  evaluation: Evaluation;
  files: ResultFile[];
  /** The conversation from the agent's take on the results onward. */
  thread: Message[];
  buttons: ActionButton[];
  showButtons: boolean;
  typing: boolean;
  preparingStudio: boolean;
  elapsedMs: number;
  muted: boolean;
  newProgress: number | null;
  onToggleMute: () => void;
  onButton: (id: string) => void;
  onSend: (text: string) => void;
  onNew: () => void;
  /** The file added again, when the decision came back without it. */
  onAddFiles?: (files: File[]) => void;
  renderText: (text: string) => ReactNode;
};

/** What the button and the agent say while the plan is written and sent (Charles 2026-11-21). */
export const PREPARING_STUDIO = "Creating Remix Plan Then Sending To Remix Studio…";

// Buttons on the decision card, and the old chat's "start over" (New decision is up top): not repeated
// as chips beside the agent.
const ON_CARD = new Set(["create_remix_plan", "open_remix_studio", "fix_lip_sync", "proceed_to_publish", "improve_help", "analyze_again", "start_over", "other_option"]);

export default function DecisionResults(p: ResultsProps) {
  const e = p.evaluation;
  const main = p.files.find((f) => f.role === "primary") ?? p.files[0];
  const video = useRef<HTMLVideoElement | null>(null);
  const studioReady = p.buttons.some((b) => b.id === "open_remix_studio");
  const disabled = p.typing || p.preparingStudio;
  const syncOff = Boolean(e.lipSync?.weak);

  // One click to the studio: the plan is written and the studio opens with it (the page goes there when
  // the plan is ready). "Open the Remix Studio" only shows when the plan is written and the creator is
  // still here; writing it again is beside it.
  // While it works, in Charles's words (2026-11-21): the plan is written first, then the studio opens.
  const fixLabel = p.preparingStudio ? PREPARING_STUDIO : syncOff ? "Fix the lip sync in the Remix Studio" : "Fix it in the Remix Studio";
  const fix = studioReady
    ? { id: "open_remix_studio", label: "Open the Remix Studio", icon: <ArrowRight className="h-4 w-4" aria-hidden /> }
    : { id: "create_remix_plan", label: fixLabel, icon: <Wand2 className="h-4 w-4" aria-hidden /> };
  const publishFirst = e.decision === "yes";

  const seek = (seconds: number) => {
    const v = video.current;
    if (!v) return;
    v.currentTime = seconds;
    v.scrollIntoView({ behavior: "smooth", block: "center" });
    void v.play().catch(() => undefined);
  };

  const actions = (
    <>
      {publishFirst ? (
        <PrimaryButton onClick={() => p.onButton("proceed_to_publish")} disabled={disabled} icon={<Store className="h-4 w-4" aria-hidden />}>Publish to KAIZORA</PrimaryButton>
      ) : (
        <PrimaryButton onClick={() => p.onButton(fix.id)} disabled={disabled} busy={p.preparingStudio} icon={fix.icon}>{fix.label}</PrimaryButton>
      )}
      {publishFirst ? (
        <SecondaryButton onClick={() => p.onButton(fix.id)} disabled={disabled} busy={p.preparingStudio}>{fix.label}</SecondaryButton>
      ) : (
        <SecondaryButton onClick={() => p.onButton("proceed_to_publish")} disabled={disabled}>Publish to KAIZORA</SecondaryButton>
      )}
      {/* Someone speaks on screen and the check passed it: the creator can still see the lips drift
          (Charles 2026-11-19: "The decision layer did not point out bad lip sync"). */}
      {e.lipSync && !syncOff && (
        <SecondaryButton onClick={() => p.onButton("fix_lip_sync")} disabled={disabled} title="The lips don't follow the words? The studio redraws the mouths to the video's own sound.">
          Fix the lip sync
        </SecondaryButton>
      )}
      {studioReady && (
        <SecondaryButton onClick={() => p.onButton("create_remix_plan")} disabled={disabled}>Write the plan again</SecondaryButton>
      )}
      <SecondaryButton onClick={() => p.onButton("improve_help")} disabled={disabled}>Help me fix it</SecondaryButton>
      <SecondaryButton onClick={() => p.onButton("analyze_again")} disabled={disabled}>Analyze again</SecondaryButton>
    </>
  );

  const caption = (
    <>
      {main?.file.name}
      {e.videoMetadata?.duration ? ` · ${e.videoMetadata.duration}` : ""}
      {e.evidenceDetails?.framesAnalyzed ? ` · ${e.evidenceDetails.framesAnalyzed} frames read` : ""}
    </>
  );

  return (
    <Page>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <AgentPill text={`decided${p.elapsedMs > 0 ? ` in ${clock(p.elapsedMs)}` : ""} · talk it through with the agent`} />
        <div className="flex items-center gap-3 text-[12px]">
          <button type="button" onClick={p.onToggleMute} title={p.muted ? "Turn the agent's voice on" : "Mute the agent's voice"} className="text-gray-400 hover:text-white transition-colors">
            {p.muted ? <VolumeX className="h-4 w-4" aria-label="Unmute" /> : <Volume2 className="h-4 w-4" aria-label="Mute" />}
          </button>
          <Link href="/decision-layer/history" className="inline-flex items-center gap-1.5 text-gray-400 hover:text-white transition-colors">
            <History className="h-3.5 w-3.5" aria-hidden /> Past decisions
          </Link>
          <button
            type="button"
            onClick={p.onNew}
            className="relative inline-flex h-8 items-center gap-1.5 overflow-hidden rounded-lg border border-white/10 px-3 text-gray-200 hover:border-white/25 hover:text-white"
          >
            {p.newProgress !== null && <span aria-hidden className="absolute inset-y-0 left-0 bg-rose-600/25" style={{ width: `${p.newProgress}%` }} />}
            <span className="relative inline-flex items-center gap-1.5">
              {p.newProgress !== null ? "Cancel" : <><Plus className="h-3.5 w-3.5" aria-hidden /> New decision</>}
            </span>
          </button>
        </div>
      </div>

      {/* The decision and the agent, side by side (the agent is as tall as the decision). */}
      <div className="mt-6 grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <DecisionSummary
          evaluation={e}
          media={!main && p.onAddFiles ? <AddFileAgain onAdd={p.onAddFiles} /> : <MainMedia file={main} videoRef={video} />}
          caption={caption}
          actions={actions}
        />
        <AgentPanel
          thread={p.thread}
          typing={p.typing}
          busyText={p.preparingStudio ? PREPARING_STUDIO : undefined}
          chips={p.showButtons && !p.typing ? p.buttons.filter((b) => !ON_CARD.has(b.id)) : []}
          onChip={p.onButton}
          onSend={p.onSend}
          renderText={p.renderText}
        />
      </div>

      <div className="mt-5">
        <DecisionDetails evaluation={e} mediaKind={main?.type} onSeek={seek} />
      </div>
    </Page>
  );
}

/**
 * The agent beside a decision: its take, its follow-ups, and a box to ask it anything, typed or said
 * (the mic is the Remix Studio's: Charles 2026-11-19, "This should be similar or the same").
 */
export function AgentPanel({
  thread,
  typing,
  busyText,
  chips,
  onChip,
  onSend,
  renderText,
  emptyHint = "Ask why it scored this way, what to fix first, or how to price it. Type it, or tap the mic and say it.",
}: {
  thread: Message[];
  typing: boolean;
  busyText?: string;
  chips: ActionButton[];
  onChip: (id: string) => void;
  onSend: (text: string) => void;
  renderText: (text: string) => ReactNode;
  emptyHint?: string;
}) {
  const [text, setText] = useState("");
  const [beforeSpeech, setBeforeSpeech] = useState("");
  const dictation = useDictation((spoken) => setText(withSpoken(beforeSpeech, spoken).slice(0, 2000)));
  const box = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: "smooth" });
  }, [thread.length, typing, chips.length]);
  const send = () => {
    const t = text.trim();
    if (!t || typing) return;
    onSend(t);
    setText("");
  };
  const press = (id: string) => {
    if (id === "ask_question" || id === "ask_question_bottom") {
      box.current?.focus();
      return;
    }
    onChip(id);
  };
  // Beside the decision on wide screens, as tall as it (the list scrolls inside); a fixed height when stacked.
  return (
    <div className="relative h-[520px] lg:h-auto lg:min-h-[480px]">
      <aside aria-label="Kaizora Agent" className="absolute inset-0 flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#151517]">
        <header className="flex h-11 shrink-0 items-center gap-2 border-b border-white/[0.06] px-4">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden />
          <h2 className="text-[12px] font-semibold">Kaizora Agent</h2>
          <span className="ml-auto text-[11px] text-gray-500">Talk it through</span>
        </header>
        <div ref={list} data-lenis-prevent className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3" aria-live="polite">
          {thread.length === 0 && !typing && <p className="text-[12px] text-gray-500">{emptyHint}</p>}
          {thread.map((m, i) => (
            <div key={i} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[92%] whitespace-pre-wrap text-[13px] leading-relaxed ${m.role === "user" ? "rounded-lg bg-white/[0.07] px-3 py-2 text-white" : "py-1 text-gray-100"}`}>
                {renderText(m.content)}
              </div>
            </div>
          ))}
          {typing && (
            <p className="flex items-center gap-2 text-[13px] text-gray-300">
              <span className="h-1.5 w-1.5 rounded-full bg-rose-400 motion-safe:animate-pulse" aria-hidden />
              {busyText ?? "Thinking…"}
            </p>
          )}
          {chips.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {chips.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => press(b.id)}
                  title={b.description}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/10 bg-[#1c1c1f] px-3 text-[12px] text-gray-200 hover:border-white/25 hover:text-white transition-colors"
                >
                  {b.id === "open_remix_studio" && <Sparkles className="h-3.5 w-3.5" aria-hidden />}
                  {b.label}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="shrink-0 border-t border-white/[0.06] p-3">
          <div className="flex items-end gap-2 rounded-xl border border-white/10 bg-[#0f0f11] px-3 py-2 focus-within:border-white/25">
            <textarea
              ref={box}
              value={text}
              onChange={(ev) => setText(ev.target.value.slice(0, 2000))}
              onKeyDown={(ev) => {
                if (ev.key === "Enter" && !ev.shiftKey) {
                  ev.preventDefault();
                  send();
                }
              }}
              rows={1}
              placeholder={dictation.listening ? "Listening… speak to the agent" : "Ask the agent, or tap the mic and say it…"}
              className="max-h-32 min-h-[24px] flex-1 resize-none bg-transparent text-[13px] leading-relaxed text-white placeholder:text-gray-500 focus:outline-none"
            />
            {dictation.supported && (
              <button
                type="button"
                onClick={() => {
                  if (!dictation.listening) setBeforeSpeech(text);
                  dictation.toggle();
                }}
                aria-pressed={dictation.listening}
                aria-label={dictation.listening ? "Stop listening" : "Speak to the agent"}
                title={dictation.listening ? "Stop listening" : "Speak to the agent"}
                className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg border transition-colors ${
                  dictation.listening ? "border-rose-500/60 bg-rose-600/15 text-rose-200" : "border-white/10 text-gray-300 hover:border-white/20 hover:text-white"
                }`}
              >
                {dictation.listening ? <MicOff className="h-4 w-4" aria-hidden /> : <Mic className="h-4 w-4" aria-hidden />}
              </button>
            )}
            <button
              type="button"
              onClick={send}
              disabled={typing || !text.trim()}
              aria-label="Send"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-rose-600 text-white hover:bg-rose-500 disabled:opacity-40"
            >
              <ArrowUp className="h-4 w-4" aria-hidden />
            </button>
          </div>
          {dictation.problem && <p role="status" className="mt-1.5 text-[11px] text-amber-200">{dictation.problem}</p>}
        </div>
      </aside>
    </div>
  );
}
