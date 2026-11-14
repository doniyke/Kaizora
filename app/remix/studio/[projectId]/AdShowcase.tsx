"use client";

import { useEffect, useRef, useState } from "react";
import { Layers } from "lucide-react";
import { remixFetch } from "@/lib/remix/clientApi";
import { AD_FORMATS, AD_FORMAT_RECIPES, adFormatLabel, type AdFormat } from "@/lib/remix/adFormatRules";
import { AD_EXAMPLES, type ShowcaseItem } from "@/lib/remix/adShowcaseRules";

type Showcase = Partial<Record<AdFormat, ShowcaseItem[]>>;
type Slide = { key: string; kind: "image" | "video"; url: string; poster?: string };

const CYCLE_MS = 4000;
/**
 * Each card takes the shape of what it shows (Charles 2026-11-09: "the cards should fit, not be altered…
 * take up all the space"): the clip fills the card exactly, nothing cut off and nothing added.
 * Until a clip has loaded, the shape most ads use (tall, 9:16).
 */
const TALL = 9 / 16;
const MEDIA = "absolute inset-0 w-full h-full object-cover transition-transform duration-700 group-hover:scale-[1.03]";
const ratioOf = (w: number, h: number) => (w > 0 && h > 0 ? w / h : null);

function useShowcase(active: boolean): Showcase {
  const [data, setData] = useState<Showcase>({});
  useEffect(() => {
    if (!active) return;
    remixFetch<{ showcase: Showcase }>("/api/remix/showcase")
      .then((r) => setData(r.showcase ?? {}))
      .catch(() => setData({}));
  }, [active]);
  return data;
}

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const m = window.matchMedia("(prefers-reduced-motion: reduce)");
    const set = () => setReduced(m.matches);
    set();
    m.addEventListener("change", set);
    return () => m.removeEventListener("change", set);
  }, []);
  return reduced;
}

/** One ad type: its versions play in turn (a soft cross-fade), the example when there are none yet. */
function AdCard({ format, items, offset, still, onPick }: { format: AdFormat; items: ShowcaseItem[]; offset: number; still: boolean; onPick: () => void }) {
  const slides: Slide[] = items.length
    ? items.map((i) => ({ key: i.versionId, kind: i.mediaType, url: i.url }))
    : [{ key: "example", kind: "video", url: AD_EXAMPLES[format].video, poster: AD_EXAMPLES[format].poster }];
  const [step, setIndex] = useState(0);
  const index = step % slides.length;
  const videos = useRef<(HTMLVideoElement | null)[]>([]);
  const [ratios, setRatios] = useState<Record<string, number>>({});
  const remember = (key: string, r: number | null) => {
    if (r) setRatios((m) => (m[key] === r ? m : { ...m, [key]: r }));
  };

  useEffect(() => {
    if (still || slides.length < 2) return;
    // Cards start a little apart so they don't all change at once.
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = setTimeout(() => {
      timer = setInterval(() => setIndex((i) => (i + 1) % slides.length), CYCLE_MS);
    }, offset);
    return () => {
      clearTimeout(start);
      if (timer) clearInterval(timer);
    };
  }, [still, slides.length, offset]);

  useEffect(() => {
    videos.current.forEach((v, i) => {
      if (!v) return;
      if (i === index && !still) void v.play().catch(() => undefined);
      else v.pause();
    });
  }, [index, still]);

  const own = items.length;
  return (
    <button type="button" onClick={onPick} className="group flex flex-col justify-start text-left" aria-label={`${adFormatLabel(format)} ad: write this request`}>
      <div style={{ aspectRatio: ratios[slides[index].key] ?? TALL }} className="relative overflow-hidden rounded-xl bg-[#151517] border border-white/[0.08] group-hover:border-rose-500/60 group-hover:shadow-[0_0_0_1px_rgba(244,63,94,0.25),0_12px_32px_rgba(0,0,0,0.45)] group-focus-visible:border-rose-500/70 transition-[border-color,box-shadow,transform] duration-300 group-hover:-translate-y-0.5">
        {slides.map((s, i) => (
          <div key={s.key} className={`absolute inset-0 transition-opacity duration-700 ${i === index ? "opacity-100" : "opacity-0"}`} aria-hidden={i !== index}>
            {s.kind === "video" ? (
              <video
                ref={(el) => {
                  videos.current[i] = el;
                }}
                src={s.poster ? s.url : `${s.url}#t=0.1`}
                poster={s.poster}
                muted
                loop
                playsInline
                preload={i === index ? "auto" : "none"}
                onLoadedMetadata={(e) => remember(s.key, ratioOf(e.currentTarget.videoWidth, e.currentTarget.videoHeight))}
                className={MEDIA}
              />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={s.url} alt="" onLoad={(e) => remember(s.key, ratioOf(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight))} className={MEDIA} />
            )}
          </div>
        ))}
        <span className="absolute left-2 top-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[11px] text-gray-200">
          {own ? `Yours · ${own} version${own === 1 ? "" : "s"}` : "Example"}
        </span>
        {slides.length > 1 && (
          <span className="absolute bottom-2 left-1/2 flex -translate-x-1/2 gap-1" aria-hidden>
            {slides.map((s, i) => (
              <span key={s.key} className={`h-1 rounded-full transition-all duration-300 ${i === index ? "w-4 bg-white" : "w-1 bg-white/50"}`} />
            ))}
          </span>
        )}
      </div>
      <p className="mt-2.5 text-[13px] font-medium text-white group-hover:text-rose-100 transition-colors duration-200">{adFormatLabel(format)} ad</p>
      <p className="mt-0.5 text-[12px] leading-relaxed text-gray-400 line-clamp-2">{AD_FORMAT_RECIPES[format].summary}</p>
    </button>
  );
}

/**
 * The ad-type cards under the prompt (Charles 2026-11-09, like the cards under
 * the text box on WonderClip): each shows that type's versions, the creator's
 * own first. A tap writes the request; nothing runs until Generate.
 */
export default function AdShowcase({ active, onPick }: { active: boolean; onPick: (text: string) => void }) {
  const showcase = useShowcase(active);
  const still = useReducedMotion();
  return (
    <div id="ad-types" className="scroll-mt-6">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="text-[13px] font-medium text-gray-300">Ad types</h3>
        <button
          type="button"
          onClick={() => onPick("Make all 6 ad types from my characters and products")}
          className="flex items-center gap-1.5 h-8 px-3 rounded-lg border border-white/10 text-[12px] text-gray-300 hover:text-white hover:border-white/25 transition-colors duration-200"
        >
          <Layers className="w-3.5 h-3.5" aria-hidden />
          All 6 at once
        </button>
      </div>
      <div role="group" aria-label="Ad types" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 items-start gap-x-3 gap-y-5">
        {AD_FORMATS.map((format, i) => (
          <AdCard
            key={format}
            format={format}
            items={showcase[format] ?? []}
            offset={i * 650}
            still={still}
            onPick={() => onPick(`A 10-second ${adFormatLabel(format)} ad with my characters and products`)}
          />
        ))}
      </div>
    </div>
  );
}

/** Quick shortcuts under the box (one per ad type, with its picture); a tap writes the request. */
export function AdChips({ onPick, compact = false }: { onPick: (text: string) => void; compact?: boolean }) {
  // Pointing at a chip shows what that ad type looks like (Charles 2026-11-09, from his reference).
  // Only when the pointer really moved onto it: the chips also appear under a resting pointer
  // (the bar opens where it was clicked), and the preview must not pop up over the text then.
  const [peek, setPeek] = useState<AdFormat | null>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  return (
    <div className={`${compact ? "mt-2" : "mt-4"} flex flex-col items-center gap-2.5`}>
      <div role="group" aria-label="Ad shortcuts" className="flex flex-wrap justify-center gap-2">
        {AD_FORMATS.map((format) => (
          <div
            key={format}
            className="relative"
            onPointerMove={(e) => {
              const was = pointer.current;
              pointer.current = { x: e.clientX, y: e.clientY };
              if (e.pointerType === "mouse" && was && (was.x !== e.clientX || was.y !== e.clientY)) setPeek(format);
            }}
            onMouseLeave={() => {
              pointer.current = null;
              setPeek((p) => (p === format ? null : p));
            }}
            onFocus={(e) => {
              if ((e.target as Element).matches(":focus-visible")) setPeek(format);
            }}
            onBlur={() => setPeek((p) => (p === format ? null : p))}
          >
            <button
              type="button"
              onClick={() => onPick(`A 10-second ${adFormatLabel(format)} ad with my characters and products`)}
              className="group flex items-center gap-2 h-8 pl-1 pr-3 rounded-lg bg-[#18181b] border border-white/[0.06] text-[12px] text-gray-300 hover:text-white hover:border-rose-500/50 hover:bg-[#1c1c20] transition-colors duration-200"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={AD_EXAMPLES[format].poster} alt="" className="w-9 h-6 rounded object-cover object-[50%_30%]" />
              <span className="text-gray-400">/</span>
              {adFormatLabel(format)}
            </button>
            {peek === format && (
              <div
                role="tooltip"
                data-peek={format}
                className={`kz-peek pointer-events-none absolute left-1/2 ${compact ? "bottom-full mb-2" : "top-full mt-2"} z-40 w-40 -translate-x-1/2 overflow-hidden rounded-xl border border-white/10 bg-[#161618] shadow-[0_16px_40px_rgba(0,0,0,0.55)]`}
              >
                <video
                  src={AD_EXAMPLES[format].video}
                  poster={AD_EXAMPLES[format].poster}
                  autoPlay
                  muted
                  loop
                  playsInline
                  style={{ aspectRatio: TALL }}
                  className="block w-full object-cover"
                />
                <div className="p-2.5">
                  <p className="text-[12px] font-medium text-white">/ {adFormatLabel(format)}</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-gray-400">{AD_FORMAT_RECIPES[format].summary}</p>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
      {!compact && <button
        type="button"
        onClick={() => document.getElementById("ad-types")?.scrollIntoView({ behavior: "smooth", block: "start" })}
        className="text-[12px] text-gray-400 hover:text-white transition-colors duration-200"
      >
        More ad types
      </button>}
    </div>
  );
}
