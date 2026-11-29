"use client";

// Multi-shot edits: choose a Studio project's video shots in order and join them into one longer video.
// The edit renders in the background and arrives as a new version of the project.

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Film, X } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { remixFetch } from "@/lib/remix/clientApi";
import { MAX_CLIPS, MAX_SEQUENCE_SECONDS } from "@/lib/enterprise/sequenceRules";
import { EmptyState, Notice, Panel, primaryButtonClass, relativeTime, secondaryButtonClass } from "../ui";

interface VersionNode {
  id: string;
  label: string | null;
  media_type: string;
  created_at: string;
  preview_url: string | null;
  children?: VersionNode[];
}

function flatten(nodes: VersionNode[]): VersionNode[] {
  return nodes.flatMap((node) => [node, ...flatten(node.children ?? [])]);
}

function SequenceEditor() {
  const projectId = useSearchParams().get("project") ?? "";
  const [shots, setShots] = useState<VersionNode[] | null>(null);
  const [title, setTitle] = useState<string>("");
  const [order, setOrder] = useState<string[]>([]);
  const [transition, setTransition] = useState<"cut" | "fade">("cut");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    Promise.all([
      remixFetch<{ versions: VersionNode[] }>(`/api/remix/projects/${projectId}/versions`),
      remixFetch<{ project: { title: string } }>(`/api/remix/projects/${projectId}`).catch(() => null),
    ])
      .then(([data, project]) => {
        if (cancelled) return;
        setShots(flatten(data.versions).filter((v) => v.media_type === "video").sort((a, b) => a.created_at.localeCompare(b.created_at)));
        setTitle(project?.project?.title ?? "");
      })
      .catch((err: Error) => !cancelled && setNotice({ tone: "error", text: err.message }));
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const byId = useMemo(() => new Map((shots ?? []).map((s) => [s.id, s])), [shots]);
  const move = (index: number, by: number) => {
    const next = [...order];
    const [id] = next.splice(index, 1);
    next.splice(index + by, 0, id);
    setOrder(next);
  };

  const render = async () => {
    setBusy(true);
    setNotice(null);
    try {
      await remixFetch(`/api/remix/projects/${projectId}/sequence`, { body: { version_ids: order, transition } });
      setNotice({ tone: "success", text: "Rendering. The edit appears in the project as a new version, and you get a notification when it's ready." });
      setOrder([]);
    } catch (err) {
      setNotice({ tone: "error", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  if (!projectId) return <EmptyState title="Choose a Studio project first">Open a client, then Edit shots together on one of its Studio projects.</EmptyState>;

  return (
    <div className="space-y-4 md:space-y-6">
      <Link href={`/remix/studio/${projectId}`} className="inline-block text-[13px] text-gray-400 hover:text-white">
        ← Back to the project
      </Link>
      <Panel
        title={`Edit shots together${title ? `: ${title}` : ""}`}
        description={`Pick the shots in the order they should play (up to ${MAX_CLIPS}, ${MAX_SEQUENCE_SECONDS / 60} minutes in all). They're matched to the first shot's frame size, and shots without sound get silence.`}
      >
        {notice && (
          <div className="mb-4">
            <Notice tone={notice.tone}>{notice.text}</Notice>
          </div>
        )}
        {!shots && <Skeleton className="h-48 w-full bg-white/10" />}
        {shots && shots.length === 0 && <EmptyState title="No video shots in this project yet">Make some in the Studio, then come back to join them.</EmptyState>}
        {shots && shots.length > 0 && (
          <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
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
                      {shot.label ?? "Result"} · {relativeTime(shot.created_at)}
                    </p>
                  </button>
                );
              })}
            </div>
            <div className="space-y-3">
              <p className="text-[13px] font-medium text-white">The edit ({order.length} shots)</p>
              {order.length === 0 ? (
                <p className="text-[12px] text-gray-400">Click shots on the left to add them in order.</p>
              ) : (
                <ol className="space-y-1.5">
                  {order.map((id, index) => (
                    <li key={`${id}-${index}`} className="flex items-center gap-2 rounded-lg border border-white/[0.08] px-2 py-1.5 text-[12px] text-gray-200">
                      <span className="w-5 text-gray-400">{index + 1}.</span>
                      <span className="min-w-0 flex-1 truncate">{byId.get(id)?.label ?? "Result"}</span>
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
                <button type="button" disabled={busy || order.length < 2} onClick={render} className={primaryButtonClass}>
                  {busy ? "Starting…" : "Render the edit"}
                </button>
                {order.length > 0 && (
                  <button type="button" onClick={() => setOrder([])} className={secondaryButtonClass}>
                    Clear
                  </button>
                )}
              </div>
              <p className="text-[12px] text-gray-400">No extra credits: joining shots you already made is free.</p>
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
