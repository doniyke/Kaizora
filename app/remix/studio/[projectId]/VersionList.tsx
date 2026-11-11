"use client";

import { Music } from "lucide-react";
import type { VersionNode } from "./types";

type Props = {
  versions: VersionNode[];
  selectedId: string | null;
  onSelect: (id: string) => void;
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

/** Versions as a strip under the stage, newest first; each shows its fidelity. */
export default function VersionList({ versions, selectedId, onSelect }: Props) {
  const rows = flatten(versions).sort((a, b) => b.number - a.number);
  if (rows.length === 0) return null;

  return (
    // A slim column on the stage's left edge (wide screens); a strip under it on phones.
    <nav aria-label="Versions" className="flex-shrink-0 px-4 pb-3 pt-4 lg:absolute lg:left-3 lg:top-16 lg:max-h-[calc(100%-14rem)] lg:z-10 lg:p-2 lg:w-[84px] lg:rounded-xl lg:bg-[#111113] lg:border lg:border-white/[0.08] lg:overflow-y-auto">
      {/* The score is how closely the result keeps your elements & characters (checked automatically). */}
      <p className="mb-2 text-[10px] uppercase tracking-wider text-gray-400" title="Score = how well it matches your elements & characters (out of 100)">
        Versions <span className="lg:hidden normal-case tracking-normal text-white/50">· score = how well it matches your elements &amp; characters</span>
      </p>
      <ul className="flex lg:flex-col gap-3 overflow-x-auto lg:overflow-x-visible pb-1 [scrollbar-width:none]">
        {rows.map((node) => {
          const selected = node.id === selectedId;
          return (
            <li key={node.id} className="flex-shrink-0">
              <button
                type="button"
                aria-current={selected ? "true" : undefined}
                aria-label={`Version ${node.number}${node.fidelity != null ? `, match score ${node.fidelity} out of 100` : ""}`}
                onClick={() => onSelect(node.id)}
                className={`group block text-left transition-transform duration-300 ${selected ? "-translate-y-0.5" : "hover:-translate-y-0.5"}`}
              >
                <span
                  className={`relative block w-16 h-16 rounded-lg overflow-hidden bg-black/60 transition-[box-shadow,opacity] duration-300 ${
                    selected ? "ring-2 ring-white/70" : "opacity-70 group-hover:opacity-100"
                  }`}
                >
                  {node.media_type === "audio" ? (
                    <span className="w-full h-full flex items-center justify-center text-rose-400" aria-hidden><Music className="w-5 h-5" /></span>
                  ) : node.preview_url && node.media_type === "video" ? (
                    <video src={node.preview_url} muted preload="metadata" aria-hidden className="w-full h-full object-cover" />
                  ) : node.preview_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={node.preview_url} alt="" className="w-full h-full object-cover" />
                  ) : null}
                </span>
                <span className="mt-1.5 flex items-baseline justify-between gap-2 px-0.5 text-[10px]">
                  <span className="text-gray-400">v{node.number}</span>
                  {node.fidelity != null && (
                    <span title="Match score out of 100" className={`font-semibold tabular-nums ${tone(node.fidelity)}`}>
                      {node.fidelity}<span className="font-normal text-white/50">/100</span>
                    </span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
