"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Play } from "lucide-react";
import type { PublicWork } from "./usePublicWork";

/** Fewer than this and the wall would look empty: the marketplace cards below carry it instead. */
const MIN_ITEMS = 4;

/** Plays while it is on screen, pauses off it (and stays still for anyone who asks for less motion). */
function WallVideo({ src, poster, title }: { src: string; poster: string | null; title: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [ratio, setRatio] = useState<number | null>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          v.preload = "auto";
          void v.play().catch(() => undefined);
        } else v.pause();
      },
      { threshold: 0.35 },
    );
    io.observe(v);
    return () => io.disconnect();
  }, []);
  return (
    <video
      ref={ref}
      src={src}
      poster={poster ?? undefined}
      muted
      loop
      playsInline
      preload="metadata"
      aria-label={title}
      onLoadedMetadata={(e) => {
        const { videoWidth: w, videoHeight: h } = e.currentTarget;
        if (w > 0 && h > 0) setRatio(w / h);
      }}
      style={{ aspectRatio: ratio ?? 9 / 16 }}
      className="block w-full object-cover transition-transform duration-700 group-hover:scale-[1.03]"
    />
  );
}

/**
 * Lots of real examples under the start screen (Davis 2026-11-21: "Just with alot more example videos"):
 * what creators have listed on the Marketplace, videos first, as a moving wall. A tap opens the listing.
 */
export default function ExampleWall({ items }: { items: PublicWork[] }) {
  const videos = items.filter((w) => w.media.kind === "video");
  const wall = (videos.length >= MIN_ITEMS ? videos : items).slice(0, 20);
  if (wall.length < MIN_ITEMS) return null;
  return (
    <section aria-labelledby="examples-title">
      <div className="mb-4 flex items-end justify-between gap-3">
        <div>
          <h3 id="examples-title" className="text-lg sm:text-xl font-semibold tracking-tight text-white">Made by creators on Kaizora</h3>
          <p className="mt-0.5 text-[13px] text-gray-400">Real work from the Marketplace. Tap one to see it.</p>
        </div>
        <Link href="/marketplace" className="flex flex-shrink-0 items-center gap-1.5 h-8 px-3 rounded-lg border border-white/10 text-[12px] text-gray-300 hover:text-white hover:border-white/25 transition-colors">
          See all <ArrowRight className="w-3.5 h-3.5" aria-hidden />
        </Link>
      </div>
      <div className="columns-2 sm:columns-3 lg:columns-4 2xl:columns-5 gap-4">
        {wall.map((w) => (
          <Link
            key={w.id}
            href={`/assets/${w.id}`}
            className="group relative mb-4 block break-inside-avoid overflow-hidden rounded-2xl border border-white/[0.1] bg-[#151517] shadow-[0_14px_36px_rgba(0,0,0,0.45)] hover:border-rose-500/60 transition-colors duration-300"
          >
            {w.media.kind === "video" ? (
              <WallVideo src={w.media.src} poster={w.media.poster} title={w.title} />
            ) : w.media.kind === "image" ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={w.media.src} alt={w.title} loading="lazy" className="block w-full object-cover transition-transform duration-700 group-hover:scale-[1.03]" />
            ) : null}
            <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/80 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300" />
            <span className="pointer-events-none absolute inset-x-0 bottom-0 p-3 translate-y-1 opacity-0 group-hover:translate-y-0 group-hover:opacity-100 transition-[opacity,transform] duration-300">
              <span className="block truncate text-[13px] font-medium text-white">{w.title}</span>
              <span className="block truncate text-[11px] text-gray-300">@{w.creator}</span>
            </span>
            {w.media.kind === "video" && (
              <span className="absolute right-2.5 top-2.5 grid place-items-center w-6 h-6 rounded-full bg-black/55 text-white" aria-hidden>
                <Play className="w-3 h-3 fill-current" />
              </span>
            )}
          </Link>
        ))}
      </div>
    </section>
  );
}
