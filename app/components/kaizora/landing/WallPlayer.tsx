"use client";

import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { ArrowRight, X } from "lucide-react";
import type { PublicWork } from "./usePublicWork";
import { supabase } from "@/lib/supabaseClient";
import { shouldCountView, viewsLabel } from "@/lib/viewCountRules";

/** The same count the listing page adds when it opens (the server skips the owner's own views). */
async function recordView(assetId: string) {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    await fetch(`/api/assets/${assetId}/view`, { method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {}, keepalive: true });
  } catch {
    // A view that didn't reach the server is only a view not counted.
  }
}

function sessionStore(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * A creator's video played on the landing page itself, with its sound and the player's controls
 * (Charles 2026-11-27: "the videos on the landing page have a play button but you can't play the video
 * from the landing page"). The listing is one tap away under it. Esc, the X or a tap outside closes it.
 */
export default function WallPlayer({
  work,
  views,
  onClose,
  onCounted,
}: {
  work: PublicWork | null;
  /** The count shown under the video, this visitor's own play included. */
  views: number;
  onClose: () => void;
  /** A play was counted: the card's count goes up at once. */
  onCounted: (assetId: string) => void;
}) {
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  // A view is counted when the video really plays, once per video in this browser session (viewCountRules.ts).
  const counted = useRef<string | null>(null);
  const countPlay = () => {
    if (!work || counted.current === work.id) return;
    counted.current = work.id;
    if (!shouldCountView(sessionStore(), work.id)) return;
    onCounted(work.id);
    void recordView(work.id);
  };

  useEffect(() => {
    if (!work) return;
    // Back to the card that opened it once the player closes, for anyone using the keyboard.
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus({ preventScroll: true });
    // Opened by a tap, so the browser lets it start with sound; if it doesn't, the controls are there.
    void videoRef.current?.play().catch(() => undefined);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      opener?.focus({ preventScroll: true });
    };
  }, [work, onClose]);

  if (!work || work.media.kind !== "video" || typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[80] grid place-items-center bg-black/80 backdrop-blur-sm p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        data-lenis-prevent
        className="kz-rise relative flex w-full max-w-[min(960px,100%)] flex-col items-center gap-3"
      >
        <div className="max-w-full overflow-hidden rounded-2xl border border-white/10 bg-black shadow-[0_30px_80px_rgba(0,0,0,0.6)]">
          <video
            ref={videoRef}
            key={work.id}
            src={work.media.src}
            poster={work.media.poster ?? undefined}
            controls
            autoPlay
            playsInline
            preload="auto"
            aria-label={work.title}
            onPlaying={countPlay}
            className="block max-h-[calc(100dvh-9rem)] max-w-full w-auto"
          />
        </div>
        <div className="flex w-full max-w-[560px] items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#151517] px-4 py-2.5">
          <div className="min-w-0 flex-1">
            <p id={titleId} className="truncate text-[14px] font-medium text-white">{work.title}</p>
            <p className="truncate text-[12px] text-gray-400">
              @{work.creator} · {work.price}
              {views > 0 && ` · ${viewsLabel(views)}`}
            </p>
          </div>
          <Link
            href={`/assets/${work.id}`}
            className="flex flex-shrink-0 items-center gap-1.5 h-8 px-3 rounded-lg border border-white/10 text-[12px] text-gray-200 hover:text-white hover:border-white/25 transition-colors duration-200"
          >
            See the listing <ArrowRight className="w-3.5 h-3.5" aria-hidden />
          </Link>
          {/* Under the video, not on it: nothing covers it (the staging badge sat over a corner button on phones). */}
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close the video"
            className="grid flex-shrink-0 place-items-center w-8 h-8 rounded-lg border border-white/10 text-gray-300 hover:text-white hover:border-white/25 transition-colors duration-200"
          >
            <X className="w-4 h-4" aria-hidden />
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
