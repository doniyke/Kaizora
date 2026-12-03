"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Clapperboard, LayoutGrid, Loader2, Music, Trash2, X } from "lucide-react";
import Dots from "./Dots";
import { openToolResult } from "./ToolKit";
import { remixFetch } from "@/lib/remix/clientApi";
import { useJoinClips } from "@/lib/remix/useJoinClips";
import { showGlobalToast } from "@/lib/globalToast";
import type { VersionNode } from "./types";

type Props = {
  projectId: string;
  versions: VersionNode[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** A version was deleted: reload the list. */
  onDeleted: (id: string) => void | Promise<void>;
};

function flatten(nodes: VersionNode[]): VersionNode[] {
  return nodes.flatMap((node) => [node, ...flatten(node.children)]);
}

/** The fidelity colour: strong results glow, weaker ones stay quiet. */
function tone(fidelity: number | null | undefined): string {
  if (fidelity == null) return "text-gray-400";
  if (fidelity >= 90) return "text-emerald-300";
  if (fidelity >= 80) return "text-amber-200";
  return "text-gray-400";
}

function Thumb({ node, className }: { node: VersionNode; className: string }) {
  return (
    <span className={`relative block overflow-hidden bg-black/60 ${className}`}>
      {node.media_type === "audio" ? (
        <span className="w-full h-full flex items-center justify-center text-rose-400" aria-hidden><Music className="w-5 h-5" /></span>
      ) : node.preview_url && node.media_type === "video" ? (
        <video src={node.preview_url} muted preload="metadata" aria-hidden className="w-full h-full object-cover" />
      ) : node.preview_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={node.preview_url} alt="" className="w-full h-full object-cover" />
      ) : null}
    </span>
  );
}

/**
 * Versions as a strip beside the stage, newest first; each shows its fidelity, scrolls,
 * and has a bin. "All" opens every version as a page (Charles 2026-11-12: "The versions
 * don't have a bin button and I can't scroll to see all of them. Is there a versions page?").
 */
export default function VersionList({ projectId, versions, selectedId, onSelect, onDeleted }: Props) {
  const rows = flatten(versions).sort((a, b) => b.number - a.number);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  // A join started on the Join clips page goes on here: how far it is, then the joined video on the canvas.
  const join = useJoinClips(projectId, (end) => {
    if (end.status === "ready") {
      showGlobalToast("success", "Your joined video is ready: it's open on the canvas.");
      openToolResult(end.version.id, null);
    } else if (end.status === "failed") showGlobalToast("error", end.error);
  });
  const joinPercent = join.state?.status === "working" ? join.state.percent : null;
  if (rows.length === 0) return null;

  async function remove(node: VersionNode) {
    setDeleting(node.id);
    try {
      await remixFetch(`/api/remix/projects/${projectId}/versions/${node.id}`, { method: "DELETE" });
      showGlobalToast("success", `Version ${node.number} deleted.`);
      setConfirming(null);
      await onDeleted(node.id);
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "That version could not be deleted.");
    } finally {
      setDeleting(null);
    }
  }

  const bin = (node: VersionNode, big = false) =>
    confirming === node.id ? (
      <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-black/85 p-1 text-center">
        <span className={big ? "text-[12px] text-white" : "text-[10px] text-white"}>Delete v{node.number}?</span>
        <span className="flex gap-1">
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); void remove(node); }}
            disabled={deleting !== null}
            className={`${big ? "h-7 px-3 text-[12px]" : "h-5 px-1.5 text-[10px]"} rounded bg-red-600 text-white disabled:opacity-50`}
          >
            {deleting === node.id ? <Dots /> : "Delete"}
          </button>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); setConfirming(null); }}
            className={`${big ? "h-7 px-3 text-[12px]" : "h-5 px-1.5 text-[10px]"} rounded text-gray-200 hover:text-white`}
          >
            Keep
          </button>
        </span>
      </span>
    ) : (
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); setConfirming(node.id); }}
        aria-label={`Delete version ${node.number}`}
        title="Delete this version"
        className="absolute top-1 right-1 p-1 rounded-md bg-black/75 text-gray-200 hover:text-red-400 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 focus:opacity-100 transition-opacity"
      >
        <Trash2 className={big ? "w-3.5 h-3.5" : "w-3 h-3"} aria-hidden />
      </button>
    );

  return (
    // A slim column on the stage's left edge (wide screens); a strip under it on phones. It scrolls.
    // It ends above the floating bar, whatever the bar's height (--versions-max, set by the page).
    <nav
      aria-label="Versions"
      data-lenis-prevent
      className="flex-shrink-0 px-4 pb-3 pt-4 lg:absolute lg:left-3 lg:top-16 lg:max-h-[var(--versions-max,calc(100%-14rem))] lg:z-10 lg:p-2 lg:w-[92px] lg:rounded-xl lg:bg-[#111113] lg:border lg:border-white/[0.08] lg:overflow-y-auto [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.25)_transparent]"
    >
      <div className="mb-2 flex lg:flex-col items-center lg:items-start justify-between gap-1">
        {/* The score is how closely the result keeps your elements & characters (checked automatically). */}
        <p className="text-[10px] uppercase tracking-wider text-gray-400" title="Score = how well it matches your elements & characters (out of 100)">
          Versions <span className="tabular-nums normal-case">{rows.length}</span>
          <span className="lg:hidden normal-case tracking-normal text-white/50"> · score = how well it matches your elements &amp; characters</span>
        </p>
        <button
          type="button"
          onClick={() => setAll(true)}
          aria-label="See all versions"
          title="See all versions"
          className="flex items-center gap-1 rounded-md px-1 py-0.5 text-[10px] text-gray-300 hover:text-white hover:bg-white/[0.06]"
        >
          <LayoutGrid className="w-3 h-3" aria-hidden /> All
        </button>
      </div>
      {/* Two or more videos: join them into one longer video (Charles 2026-11-30: "Still don't see where clips can be put together"). */}
      {rows.filter((r) => r.media_type === "video").length >= 2 && (
        <Link
          href={`/remix/sequence?project=${projectId}`}
          className="mb-2 flex items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-white/15 px-2 py-1.5 text-[11px] font-medium text-gray-100 hover:border-white/30 hover:bg-white/[0.06] lg:w-full lg:flex-col lg:gap-0.5 lg:px-1"
          title={join.working ? "Your clips are being joined into one video" : "Join these videos into one longer video"}
        >
          {join.working ? <Loader2 className="w-3.5 h-3.5 animate-spin text-rose-400" aria-hidden /> : <Clapperboard className="w-3.5 h-3.5" aria-hidden />}
          <span role={join.working ? "status" : undefined} className="tabular-nums">{join.working ? `Joining${joinPercent !== null ? ` ${joinPercent}%` : "…"}` : "Join clips"}</span>
        </Link>
      )}
      <ul className="flex lg:flex-col gap-3 overflow-x-auto lg:overflow-x-visible pb-1 [scrollbar-width:thin]">
        {rows.map((node) => {
          const selected = node.id === selectedId;
          return (
            <li key={node.id} className="group relative flex-shrink-0">
              <button
                type="button"
                aria-current={selected ? "true" : undefined}
                aria-label={`Version ${node.number}${node.fidelity != null ? `, match score ${node.fidelity} out of 100` : ""}`}
                onClick={() => onSelect(node.id)}
                className={`block text-left transition-transform duration-300 ${selected ? "-translate-y-0.5" : "hover:-translate-y-0.5"}`}
              >
                <Thumb
                  node={node}
                  className={`w-16 h-16 rounded-lg transition-[box-shadow,opacity] duration-300 ${selected ? "ring-2 ring-white/70" : "opacity-70 group-hover:opacity-100"}`}
                />
                <span className="mt-1.5 flex items-baseline justify-between gap-2 px-0.5 text-[10px] w-16">
                  <span className="text-gray-400">v{node.number}</span>
                  {node.fidelity != null && (
                    <span title="Match score out of 100" className={`font-semibold tabular-nums ${tone(node.fidelity)}`}>
                      {node.fidelity}<span className="font-normal text-white/50">/100</span>
                    </span>
                  )}
                </span>
              </button>
              <span className="absolute inset-x-0 top-0 h-16 w-16 pointer-events-none [&>*]:pointer-events-auto">{bin(node)}</span>
            </li>
          );
        })}
      </ul>
      {all && (
        <AllVersions
          rows={rows}
          selectedId={selectedId}
          onPick={(id) => { onSelect(id); setAll(false); }}
          onClose={() => { setAll(false); setConfirming(null); }}
          bin={(node) => bin(node, true)}
        />
      )}
    </nav>
  );
}

/** Every version on one page: bigger, with its name, score and a bin. */
function AllVersions({ rows, selectedId, onPick, onClose, bin }: {
  rows: VersionNode[]; selectedId: string | null; onPick: (id: string) => void; onClose: () => void; bin: (node: VersionNode) => React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[60] grid place-items-center bg-black/75 p-3 sm:p-6" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="versions-title"
        onClick={(e) => e.stopPropagation()}
        className="flex flex-col w-full max-w-5xl h-[min(88vh,820px)] rounded-2xl bg-[#131315] border border-white/10 overflow-hidden"
      >
        <header className="flex items-center gap-3 px-5 h-14 flex-shrink-0 border-b border-white/[0.06]">
          <h2 id="versions-title" className="text-[15px] font-medium text-white">All versions</h2>
          <span className="text-[12px] text-gray-400">{rows.length} · newest first · score = how well it matches your elements &amp; characters</span>
          <button type="button" onClick={onClose} aria-label="Close" className="ml-auto p-1 text-gray-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </header>
        <ul data-lenis-prevent className="flex-1 min-h-0 overflow-y-auto p-5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4 content-start">
          {rows.map((node) => (
            <li key={node.id} className="group relative">
              <button type="button" onClick={() => onPick(node.id)} className="block w-full text-left">
                <Thumb node={node} className={`w-full aspect-square rounded-xl ${node.id === selectedId ? "ring-2 ring-white/70" : "border border-white/[0.06] group-hover:border-white/20"}`} />
                <span className="mt-2 flex items-baseline justify-between gap-2 text-[12px]">
                  <span className="truncate text-gray-200">v{node.number}{node.label ? ` · ${node.label}` : ""}</span>
                  {node.fidelity != null && <span className={`flex-shrink-0 font-semibold tabular-nums ${tone(node.fidelity)}`}>{node.fidelity}<span className="font-normal text-white/50">/100</span></span>}
                </span>
                <span className="block text-[11px] text-gray-400">{new Date(node.created_at).toLocaleString()}</span>
              </button>
              <span className="absolute inset-x-0 top-0 aspect-square pointer-events-none [&>*]:pointer-events-auto">{bin(node)}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>,
    document.body,
  );
}
