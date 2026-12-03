"use client";

// Join clips: choose a Remix Studio project's video results in order and join them into one longer video
// (Charles 2026-11-30: "Still don't see where clips can be put together"; opened from the Studio's Versions
// strip). The video renders in the background and arrives as a new version of the project.

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, CheckCircle2, Film, Loader2, X } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { remixFetch } from "@/lib/remix/clientApi";
import { oneTakePerClip } from "@/lib/remix/continueRules";
import { MAX_CLIPS, MAX_SEQUENCE_SECONDS } from "@/lib/enterprise/sequenceRules";
import { useJoinClips, type JoinRun, type JoinState } from "@/lib/remix/useJoinClips";
import { EmptyState, Notice, Panel, primaryButtonClass, relativeTime, secondaryButtonClass } from "@/app/agency/ui";

interface VersionNode {
  id: string;
  number: number;
  job_id?: string | null;
  fidelity?: number | null;
  label: string | null;
  media_type: string;
  created_at: string;
  preview_url: string | null;
  children?: VersionNode[];
}

function flatten(nodes: VersionNode[]): VersionNode[] {
  return nodes.flatMap((node) => [node, ...flatten(node.children ?? [])]);
}

/** A clip's name as the Studio shows it: "v3 · Try 2", and never just "Result" for every one. */
const clipName = (shot: VersionNode | undefined) => (shot ? `v${shot.number}${shot.label ? ` · ${shot.label}` : ""}` : "Deleted clip");

function elapsed(from: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - from) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** The render while it runs: what it is doing, how far it is and for how long. */
function Working({ run, state }: { run: JoinRun; state: JoinState | null }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  const now = state?.status === "working" ? state : null;
  const percent = now?.percent ?? null;
  return (
    <div role="status" className="rounded-2xl border border-white/10 bg-[#0d0d0f] p-5 md:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <Loader2 className="h-5 w-5 animate-spin text-rose-400" aria-hidden />
        <p className="text-[15px] font-medium text-white">
          {now?.label ?? "Joining your clips"}
          {percent !== null && <span className="tabular-nums text-gray-300"> · {percent}%</span>}
        </p>
        <span className="ml-auto text-[13px] tabular-nums text-gray-400" aria-hidden>{elapsed(run.startedAt)}</span>
      </div>
      <div className="mt-4 h-2 overflow-hidden rounded-full bg-white/10">
        <div
          className={`h-full rounded-full bg-rose-500 transition-[width] duration-700 ${percent === null ? "w-1/3 animate-pulse" : ""}`}
          style={percent === null ? undefined : { width: `${Math.max(3, percent)}%` }}
        />
      </div>
      <p className="mt-3 text-[13px] text-gray-400">
        {run.clips} clips into one video. You can leave this page: it keeps going, and you get a notification when it&apos;s ready.
      </p>
    </div>
  );
}

function SequenceEditor() {
  const projectId = useSearchParams().get("project") ?? "";
  const [shots, setShots] = useState<VersionNode[] | null>(null);
  const [title, setTitle] = useState<string>("");
  const [order, setOrder] = useState<string[]>([]);
  const [transition, setTransition] = useState<"cut" | "fade">("cut");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadShots = useCallback(async () => {
    const data = await remixFetch<{ versions: VersionNode[] }>(`/api/remix/projects/${projectId}/versions`);
    setShots(flatten(data.versions).filter((v) => v.media_type === "video").sort((a, b) => a.created_at.localeCompare(b.created_at)));
  }, [projectId]);

  // The joined video joins the list too; a failed one leaves the chosen clips as they were, to try again.
  const join = useJoinClips(projectId, (end) => {
    if (end.status !== "ready") return;
    setOrder([]);
    void loadShots().catch(() => undefined);
  });

  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    // It sets the list after the answer arrives, not while the effect runs.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadShots().catch((err: Error) => !cancelled && setError(err.message));
    remixFetch<{ project: { title: string } }>(`/api/remix/projects/${projectId}`)
      .then((data) => !cancelled && setTitle(data.project?.title ?? ""))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [projectId, loadShots]);

  const byId = useMemo(() => new Map((shots ?? []).map((s) => [s.id, s])), [shots]);
  const move = (index: number, by: number) => {
    const next = [...order];
    const [id] = next.splice(index, 1);
    next.splice(index + by, 0, id);
    setOrder(next);
  };

  const render = async () => {
    setBusy(true);
    setError(null);
    try {
      const { join_id } = await remixFetch<{ join_id: string }>(`/api/remix/projects/${projectId}/sequence`, { body: { version_ids: order, transition } });
      join.start(join_id, order.length);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!projectId) {
    return (
      <div className="mx-auto max-w-6xl px-3 py-6 md:px-6">
        <EmptyState title="Open a project first">In the Remix Studio, make two or more videos, then press Join clips under Versions.</EmptyState>
      </div>
    );
  }

  const clips = oneTakePerClip(shots ?? []).slice(0, MAX_CLIPS);
  const ready = join.state?.status === "ready" ? join.state.version : null;
  const problem = error ?? (join.state?.status === "failed" ? join.state.error : null);

  return (
    <div className="mx-auto max-w-6xl space-y-4 px-3 py-6 md:space-y-6 md:px-6">
      <Link href={`/remix/studio/${projectId}`} className="inline-block text-[13px] text-gray-400 hover:text-white">
        ← Back to the Studio
      </Link>
      <Panel
        title={`Join clips into one video${title ? `: ${title}` : ""}`}
        description={`Click the clips in the order they should play (up to ${MAX_CLIPS}, ${MAX_SEQUENCE_SECONDS / 60} minutes in all). The new video comes back to this project as its own version.`}
      >
        {problem && (
          <div className="mb-4">
            <Notice tone="error">{problem}</Notice>
          </div>
        )}
        {join.working && join.run && (
          <div className="mb-5">
            <Working run={join.run} state={join.state} />
          </div>
        )}
        {ready && (
          <div className="mb-5 grid gap-5 rounded-2xl border border-emerald-500/30 bg-[#0d0d0f] p-5 md:grid-cols-[minmax(0,320px)_1fr] md:p-6">
            {ready.preview_url && <video src={ready.preview_url} controls playsInline className="max-h-[420px] w-full rounded-xl bg-black" />}
            <div className="flex flex-col justify-center gap-4">
              <p role="status" className="flex items-center gap-2 text-[15px] font-medium text-white">
                <CheckCircle2 className="h-5 w-5 text-emerald-400" aria-hidden /> Your joined video is ready
              </p>
              <p className="text-[13px] text-gray-400">It&apos;s saved in this project as its own version, and your clips are unchanged.</p>
              <div className="flex flex-wrap gap-2">
                <Link href={`/remix/studio/${projectId}?version=${ready.id}`} className={primaryButtonClass}>Open in the Studio</Link>
                <button type="button" onClick={join.clear} className={secondaryButtonClass}>Join other clips</button>
              </div>
            </div>
          </div>
        )}
        {!shots && !error && <Skeleton className="h-48 w-full bg-white/10" />}
        {shots && shots.length === 0 && <EmptyState title="No videos in this project yet">Make two or more in the Studio, then come back to join them.</EmptyState>}
        {shots && shots.length > 0 && (
          <div className={`grid gap-5 lg:grid-cols-[1fr_340px] ${join.working ? "pointer-events-none opacity-40" : ""}`} aria-hidden={join.working || undefined} inert={join.working || undefined}>
            <div className="grid grid-cols-2 content-start gap-3 sm:grid-cols-3">
              {shots.map((shot) => {
                const count = order.filter((id) => id === shot.id).length;
                return (
                  <button
                    key={shot.id}
                    type="button"
                    disabled={order.length >= MAX_CLIPS}
                    onClick={() => setOrder([...order, shot.id])}
                    className="group overflow-hidden rounded-xl border border-white/[0.06] bg-[#0d0d0f] text-left transition-colors hover:border-white/20 disabled:opacity-50"
                  >
                    <div className="relative aspect-video bg-black">
                      {shot.preview_url ? <video src={shot.preview_url} muted playsInline preload="metadata" className="h-full w-full object-cover" /> : <Film className="m-auto h-6 w-6 text-gray-500" aria-hidden />}
                      {count > 0 && <span className="absolute right-2 top-2 rounded-full bg-rose-600 px-2 py-0.5 text-[11px] font-semibold text-white">×{count}</span>}
                    </div>
                    <p className="truncate p-2 text-[12px] text-gray-300">
                      {clipName(shot)} · {relativeTime(shot.created_at)}
                    </p>
                  </button>
                );
              })}
            </div>
            <div className="space-y-3">
              <p className="text-[13px] font-medium text-white">Your video ({order.length} clips)</p>
              {order.length === 0 ? (
                <div className="space-y-2">
                  <p className="text-[12px] text-gray-400">Click the clips to add them, in order.</p>
                  {clips.length >= 2 && (
                    <button type="button" onClick={() => setOrder(clips.map((s) => s.id))} className={secondaryButtonClass}>
                      Add all {clips.length} clips in the order made
                    </button>
                  )}
                </div>
              ) : (
                <ol className="space-y-1.5">
                  {order.map((id, index) => (
                    <li key={`${id}-${index}`} className="flex items-center gap-2 rounded-lg border border-white/[0.08] px-2 py-1.5 text-[12px] text-gray-200">
                      <span className="w-5 text-gray-400">{index + 1}.</span>
                      <span className="min-w-0 flex-1 truncate">{clipName(byId.get(id))}</span>
                      <button type="button" disabled={index === 0} onClick={() => move(index, -1)} aria-label="Earlier" className="text-gray-400 hover:text-white disabled:opacity-30">
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button type="button" disabled={index === order.length - 1} onClick={() => move(index, 1)} aria-label="Later" className="text-gray-400 hover:text-white disabled:opacity-30">
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button type="button" onClick={() => setOrder(order.filter((_, i) => i !== index))} aria-label="Remove" className="text-gray-400 hover:text-white">
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ol>
              )}
              <div className="flex gap-2">
                {(["cut", "fade"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={transition === t}
                    onClick={() => setTransition(t)}
                    className={`rounded-full border px-3 py-1 text-[12px] ${transition === t ? "border-rose-500 bg-rose-500/15 text-white" : "border-white/10 text-gray-300"}`}
                  >
                    {t === "cut" ? "Straight cuts" : "Fade through black"}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy || join.working || order.length < 2} onClick={render} className={primaryButtonClass}>
                  {busy ? "Starting…" : "Join clips"}
                </button>
                {order.length > 0 && (
                  <button type="button" onClick={() => setOrder([])} className={secondaryButtonClass}>
                    Clear
                  </button>
                )}
              </div>
              <p className="text-[12px] text-gray-400">Free: joining clips you already made costs no credits.</p>
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}

export default function SequencePage() {
  return (
    <Suspense fallback={<Skeleton className="h-64 w-full bg-white/10" />}>
      <SequenceEditor />
    </Suspense>
  );
}
