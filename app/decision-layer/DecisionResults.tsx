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
  Music,
  Plus,
  RotateCcw,
  Sparkles,
  Store,
  Volume2,
  VolumeX,
  Wand2,
} from "lucide-react";
import StudioBackdrop from "@/app/remix/studio/[projectId]/StudioBackdrop";
import { ReadinessRadar } from "@/app/components/decision-layer/EvaluationVisuals";
import type { Evaluation } from "@/lib/decisionLayerEvaluation";

// The Decision Layer after Analyze, in the start screen's look (Charles 2026-11-19: "I like the decision
// layer new look but after evaluation I see the same old rendering"). The same evaluation and the same
// actions as before (they go through the page's own handlers); only the presentation is new.

export type ResultFile = { file: File; preview: string | null; type: string; role: "primary" | "supporting" };
type Message = { role: "agent" | "user"; content: string };
type ActionButton = { id: string; label: string; description?: string };

const KIND_ICON: Record<string, typeof Film> = { video: Film, audio: Music, image: ImageIcon };
const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const tone = (n: number) => (n >= 80 ? "text-emerald-300" : n >= 60 ? "text-amber-200" : "text-rose-300");

const VERDICT: Record<string, { label: string; chip: string }> = {
  yes: { label: "Ready", chip: "border-emerald-400/40 bg-emerald-400/10 text-emerald-200" },
  "not-yet": { label: "Almost there", chip: "border-amber-300/40 bg-amber-300/10 text-amber-100" },
  no: { label: "Not yet", chip: "border-rose-500/40 bg-rose-500/10 text-rose-200" },
};

function Page({ children }: { children: ReactNode }) {
  return (
    <div className="relative min-h-[calc(100vh-68px)] overflow-hidden bg-[#0c0c0e] text-white">
      <StudioBackdrop />
      {/* The top room clears the staging badge (fixed, top right), as on the start screen. */}
      <div className="relative z-10 mx-auto w-full max-w-6xl px-4 pt-10 pb-16 sm:pt-14">{children}</div>
    </div>
  );
}

function AgentPill({ text }: { text: string }) {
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

function Card({ title, aside, children, className = "" }: { title?: string; aside?: ReactNode; children: ReactNode; className?: string }) {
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
  const Icon = KIND_ICON[kind] ?? FileText;
  return (
    <div className="grid place-items-center gap-2 rounded-xl bg-black/40 px-4 py-10 text-gray-300">
      <Icon className="h-8 w-8" aria-hidden />
      <span className="max-w-full truncate text-[12px]">{file.file.name}</span>
    </div>
  );
}

const STEPS = [
  { title: "Reads your files", text: "Frames, sound, words", at: 0 },
  { title: "Finds the blockers", text: "What stops it selling", at: 9_000 },
  { title: "Scores readiness", text: "Against your goal and bar", at: 22_000 },
  { title: "Plans the fix", text: "Straight into the Remix Studio", at: 40_000 },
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
            <p className="text-center text-[11px] text-gray-500">Pictures take under a minute; videos a few minutes. Stay on this page.</p>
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
  renderText: (text: string) => ReactNode;
};

export default function DecisionResults(p: ResultsProps) {
  const e = p.evaluation;
  const main = p.files.find((f) => f.role === "primary") ?? p.files[0];
  const video = useRef<HTMLVideoElement | null>(null);
  const verdict = VERDICT[e.decision] ?? VERDICT.no;
  const score = Math.round(e.overallReadiness ?? e.scores?.overall ?? 0);
  const remixReady = p.buttons.some((b) => b.id === "open_remix_studio");
  const fixes = e.exactEdits?.length
    ? e.exactEdits
    : (e.whereToStart?.steps?.length ? e.whereToStart.steps : e.coachingRoadmap?.[0]?.actions ?? []).map((edit) => ({ edit, why: "", effort: "Quick" as const }));
  const notes = (e.frameNotes ?? []).slice(0, 8);
  const seen = e.whatISaw ?? e.whatIRead ?? e.whatIHeard;
  const seenTitle = e.whatISaw ? "What I saw" : e.whatIRead ? "What I read" : "What I heard";
  const price = e.honestPricing && Number.isFinite(e.honestPricing.low) && e.honestPricing.high > 0
    ? `${e.honestPricing.currency === "USD" || !e.honestPricing.currency ? "$" : `${e.honestPricing.currency} `}${e.honestPricing.low}–${e.honestPricing.high}`
    : e.pricingGuidance?.currentRange ?? null;

  const fix = remixReady
    ? { id: "open_remix_studio", label: "Open the Remix Studio", busy: false }
    : { id: "create_remix_plan", label: p.preparingStudio ? "Writing the fix plan…" : "Fix it in the Remix Studio", busy: p.preparingStudio };
  const publish = { id: "proceed_to_publish", label: "Publish to KAIZORA" };
  const primary = e.decision === "yes" ? publish : fix;
  const disabled = p.typing || p.preparingStudio;

  const seek = (seconds: number | null) => {
    if (seconds === null || !video.current) return;
    video.current.currentTime = seconds;
    void video.current.play().catch(() => undefined);
  };

  return (
    <Page>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <AgentPill text={`decided${p.elapsedMs > 0 ? ` in ${clock(p.elapsedMs)}` : ""} · ask it anything about this`} />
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

      <div className="mt-6 grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-5">
          {/* The decision: verdict, readiness, and what to do now. */}
          <Card className="!p-0 overflow-hidden">
            <div className="grid gap-0 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
              <div className="border-b border-white/6 p-4 md:border-b-0 md:border-r">
                <MainMedia file={main} videoRef={video} />
                <p className="mt-2 truncate text-[11px] text-gray-500">
                  {main?.file.name}
                  {e.videoMetadata?.duration ? ` · ${e.videoMetadata.duration}` : ""}
                  {e.evidenceDetails?.framesAnalyzed ? ` · ${e.evidenceDetails.framesAnalyzed} frames read` : ""}
                </p>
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
                <div className="mt-auto flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => p.onButton(primary.id)}
                    className="inline-flex h-10 items-center gap-2 rounded-lg bg-rose-600 px-4 text-[13px] font-medium text-white hover:bg-rose-500 disabled:opacity-60 transition-colors"
                  >
                    {"busy" in primary && primary.busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : primary.id === "proceed_to_publish" ? <Store className="h-4 w-4" aria-hidden /> : <Wand2 className="h-4 w-4" aria-hidden />}
                    {primary.label}
                    {primary.id === "open_remix_studio" && <ArrowRight className="h-4 w-4" aria-hidden />}
                  </button>
                  {[primary.id === publish.id ? fix : { ...publish, busy: false }, { id: "improve_help", label: "Help me fix it", busy: false }, { id: "analyze_again", label: "Analyze again", busy: false }].map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => p.onButton(b.id)}
                      className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-white/10 bg-[#151517] px-3.5 text-[13px] text-gray-200 hover:border-white/25 hover:text-white disabled:opacity-50 transition-colors"
                    >
                      {b.busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
                      {b.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </Card>

          {/* The fix plan: what to change, in order (the Remix Studio works from it). */}
          {fixes.length > 0 && (
            <Card title="The fix plan" aside={<span className="text-[11px] text-gray-500">The Remix Studio works from this</span>}>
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

          {/* Issues pinned to a moment of the video: a click plays it from there. */}
          {notes.length > 0 && (
            <Card title={main?.type === "video" || main?.type === "audio" ? "Moments to fix" : "Spots to fix"}>
              <ul className="space-y-1.5">
                {notes.map((n, i) => (
                  <li key={i}>
                    <button
                      type="button"
                      onClick={() => seek(n.seconds)}
                      disabled={n.seconds === null || main?.type !== "video"}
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

          <div className="grid gap-5 md:grid-cols-2">
            {/* Readiness, axis by axis. */}
            {e.readinessScores?.length > 0 && (
              <Card title="Readiness" aside={<span className={`text-[12px] font-semibold tabular-nums ${tone(score)}`}>{score}/100</span>}>
                {/* The radar lists each axis's score under it (the same chart as in Past decisions). */}
                <div className="flex justify-center [&_svg]:max-w-full"><ReadinessRadar scores={e.readinessScores} /></div>
              </Card>
            )}

            <div className="space-y-5">
              {(e.contentCritique?.strengths?.length || e.contentCritique?.weaknesses?.length) ? (
                <Card title="What works, what doesn't">
                  <ul className="space-y-2 text-[12px] leading-relaxed">
                    {(e.contentCritique.strengths ?? []).slice(0, 3).map((s, i) => (
                      <li key={`s${i}`} className="flex gap-2 text-gray-300"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" aria-hidden />{s}</li>
                    ))}
                    {(e.contentCritique.weaknesses ?? []).slice(0, 4).map((w, i) => (
                      <li key={`w${i}`} className="flex gap-2 text-gray-300"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-200" aria-hidden />{w}</li>
                    ))}
                  </ul>
                </Card>
              ) : null}
              {seen && (
                <Card title={seenTitle}>
                  <dl className="space-y-1.5 text-[12px]">
                    {Object.entries(seen).filter(([, v]) => typeof v === "string" && v.trim()).map(([k, v]) => (
                      <div key={k} className="flex gap-3">
                        <dt className="w-24 shrink-0 capitalize text-gray-500">{k.replace(/([A-Z])/g, " $1").toLowerCase()}</dt>
                        <dd className="min-w-0 text-gray-300">{String(v)}</dd>
                      </div>
                    ))}
                  </dl>
                </Card>
              )}
            </div>
          </div>

          {/* The road from here, and what it can sell for at each step. */}
          {(e.coachingRoadmap?.length > 0 || e.pricingGuidance?.tiers?.length > 0) && (
            <div className="grid gap-5 md:grid-cols-2">
              {e.coachingRoadmap?.length > 0 && (
                <Card title="The road to ready">
                  <ol className="space-y-3">
                    {e.coachingRoadmap.slice(0, 3).map((ph, i) => (
                      <li key={i}>
                        <p className="flex items-center gap-2 text-[12px] text-white">
                          {ph.title}
                          {(ph.timeframe || ph.timeEstimate) && <span className="inline-flex items-center gap-1 text-[11px] text-gray-500"><Clock className="h-3 w-3" aria-hidden />{ph.timeframe || ph.timeEstimate}</span>}
                        </p>
                        <ul className="mt-1 space-y-1">
                          {ph.actions.slice(0, 4).map((a, j) => (
                            <li key={j} className="text-[12px] leading-relaxed text-gray-400">· {a}</li>
                          ))}
                        </ul>
                      </li>
                    ))}
                  </ol>
                </Card>
              )}
              {e.pricingGuidance?.tiers?.length > 0 && (
                <Card title="Pricing">
                  <ul className="space-y-2">
                    {e.pricingGuidance.tiers.slice(0, 3).map((t) => (
                      <li key={t.tier} className="rounded-xl border border-white/6 bg-[#151517] p-3">
                        <div className="flex items-center justify-between text-[12px]">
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
            </div>
          )}
        </div>

        <AgentPanel {...p} />
      </div>
    </Page>
  );
}

/** The agent beside the results: its take, its follow-ups and buttons, and a box to ask it anything. */
function AgentPanel(p: ResultsProps) {
  const [text, setText] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: "smooth" });
  }, [p.thread.length, p.typing, p.showButtons]);
  // Buttons already on the decision card, and the old chat's "start over" (New decision is up top), aren't repeated.
  const SHOWN = new Set(["create_remix_plan", "proceed_to_publish", "improve_help", "analyze_again", "start_over", "other_option"]);
  const chips = p.showButtons && !p.typing ? p.buttons.filter((b) => !SHOWN.has(b.id)) : [];
  const send = () => {
    const t = text.trim();
    if (!t || p.typing) return;
    p.onSend(t);
    setText("");
  };
  const press = (id: string) => {
    if (id === "ask_question" || id === "ask_question_bottom") {
      box.current?.focus();
      return;
    }
    p.onButton(id);
  };
  // Sticky under the fixed navbar (68px), and short enough that its box shows before any scroll.
  return (
    <aside aria-label="Kaizora Agent" className="flex min-h-[420px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#151517] lg:sticky lg:top-[84px] lg:h-[calc(100vh-200px)]">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-white/[0.06] px-4">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden />
        <h2 className="text-[12px] font-semibold">Kaizora Agent</h2>
        <span className="ml-auto text-[11px] text-gray-500">Your decision, talked through</span>
      </header>
      <div ref={list} data-lenis-prevent className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3" aria-live="polite">
        {p.thread.length === 0 && !p.typing && (
          <p className="text-[12px] text-gray-500">Ask why it scored this way, what to fix first, or how to price it.</p>
        )}
        {p.thread.map((m, i) => (
          <div key={i} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
            <div className={`max-w-[92%] whitespace-pre-wrap text-[13px] leading-relaxed ${m.role === "user" ? "rounded-lg bg-white/[0.07] px-3 py-2 text-white" : "py-1 text-gray-100"}`}>
              {p.renderText(m.content)}
            </div>
          </div>
        ))}
        {p.typing && (
          <p className="flex items-center gap-2 text-[13px] text-gray-300">
            <span className="h-1.5 w-1.5 rounded-full bg-rose-400 motion-safe:animate-pulse" aria-hidden />
            {p.preparingStudio ? "Writing the fix plan for the Remix Studio…" : "Thinking…"}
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
                className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12px] transition-colors ${
                  b.id === "open_remix_studio" ? "border-rose-500/70 bg-rose-600 text-white hover:bg-rose-500" : "border-white/10 bg-[#1c1c1f] text-gray-200 hover:border-white/25 hover:text-white"
                }`}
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
            placeholder="Ask the agent about this decision…"
            className="max-h-32 min-h-[24px] flex-1 resize-none bg-transparent text-[13px] leading-relaxed text-white placeholder:text-gray-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={send}
            disabled={p.typing || !text.trim()}
            aria-label="Send"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-rose-600 text-white hover:bg-rose-500 disabled:opacity-40"
          >
            <ArrowUp className="h-4 w-4" aria-hidden />
          </button>
        </div>
      </div>
    </aside>
  );
}
