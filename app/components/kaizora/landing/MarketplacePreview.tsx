"use client";

import Link from "next/link";
import { ArrowRight, Music, FileText } from "lucide-react";
import type { PublicWork } from "./usePublicWork";
import { viewsLabel } from "@/lib/viewCountRules";

const SHOWN = 8;

/**
 * The Marketplace, previewed at the bottom of the landing page (Charles 2026-11-21: "The market place
 * preview cards would still be displayed below. I would remove the created on date though"): what it
 * is, the price and who made it, nothing dated.
 */
export default function MarketplacePreview({ items, loading, skip = [] }: { items: PublicWork[]; loading: boolean; skip?: string[] }) {
  // Not the ones already on the example wall above, unless that leaves too few.
  const fresh = items.filter((w) => !skip.includes(w.id));
  const cards = (fresh.length >= 4 ? fresh : items).slice(0, SHOWN);
  if (!loading && cards.length === 0) return null;
  return (
    <section id="browse" aria-labelledby="marketplace-title" className="scroll-mt-20">
      <div className="mb-4 flex items-end justify-between gap-3">
        <div>
          <h3 id="marketplace-title" className="text-lg sm:text-xl font-semibold tracking-tight text-white">From the Marketplace</h3>
          <p className="mt-0.5 text-[13px] text-gray-400">AI videos, images and prompts, each with a clear license.</p>
        </div>
        <Link href="/marketplace" className="flex flex-shrink-0 items-center gap-1.5 h-8 px-3 rounded-lg border border-white/10 text-[12px] text-gray-300 hover:text-white hover:border-white/25 transition-colors">
          Open the Marketplace <ArrowRight className="w-3.5 h-3.5" aria-hidden />
        </Link>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {loading && cards.length === 0
          ? Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="rounded-2xl border border-white/[0.06] bg-[#121214] overflow-hidden">
                <div className="aspect-[4/3] bg-white/[0.04] animate-pulse" />
                <div className="p-3 space-y-2">
                  <div className="h-3.5 w-3/4 rounded bg-white/[0.05]" />
                  <div className="h-3 w-1/3 rounded bg-white/[0.04]" />
                </div>
              </div>
            ))
          : cards.map((w) => (
              <Link
                key={w.id}
                href={`/assets/${w.id}`}
                className="group flex flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#121214] shadow-[0_14px_36px_rgba(0,0,0,0.4)] hover:border-white/25 hover:-translate-y-0.5 transition-[border-color,transform] duration-300"
              >
                <div className="relative aspect-[4/3] overflow-hidden bg-[#0b0b0d]">
                  {w.media.kind === "video" ? (
                    <video src={w.media.src} poster={w.media.poster ?? undefined} muted playsInline preload="metadata" className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-[1.04]" />
                  ) : w.media.kind === "image" ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={w.media.src} alt="" loading="lazy" className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-[1.04]" />
                  ) : (
                    <span className="grid place-items-center w-full h-full text-gray-400">{w.type === "audio" ? <Music className="w-6 h-6" /> : <FileText className="w-6 h-6" />}</span>
                  )}
                  <span className="absolute left-2.5 top-2.5 rounded-md bg-black/60 backdrop-blur-sm px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-gray-200">{w.type}</span>
                  <span className={`absolute right-2.5 top-2.5 rounded-md bg-black/60 backdrop-blur-sm px-1.5 py-0.5 text-[12px] font-semibold ${w.price === "Free" ? "text-emerald-300" : "text-white"}`}>{w.price}</span>
                </div>
                <div className="p-3">
                  <p className="truncate text-[13px] font-medium text-white group-hover:text-rose-100 transition-colors">{w.title}</p>
                  <p className="mt-0.5 truncate text-[12px] text-gray-400">
                    by @{w.creator}
                    {w.views > 0 && ` · ${viewsLabel(w.views)}`}
                  </p>
                </div>
              </Link>
            ))}
      </div>
    </section>
  );
}
