"use client";

// Video cards that play while the pointer is on them, like a feed (Charles 2026-11-14: the recent
// creations stayed still on hover). One way for every card: the whole card starts and stops it,
// keyboard focus too; the video is muted from code (browsers only start muted video without a
// click); it buffers once hovered; Safari shows a first frame; and a link that has expired (the
// studio's previews are signed for an hour) asks for fresh links instead of failing silently.

import { useCallback, useEffect, useRef, useState } from "react";

/** Preview links are signed for an hour: lists are read again before that, so a card never holds a dead link. */
export const PREVIEW_REFRESH_MS = 45 * 60_000;

/** Calls `refresh` every PREVIEW_REFRESH_MS while the page is open. */
export function useRefreshBeforeExpiry(refresh: () => void, active = true) {
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(refresh, PREVIEW_REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh, active]);
}

/** The card's handlers and the video's ref. */
export function useHoverVideo(onBroken?: () => void) {
  const ref = useRef<HTMLVideoElement | null>(null);
  const wanted = useRef(false);
  // Shown as a small spinner while a hovered video is still buffering, so a slow start never looks broken.
  const [loading, setLoading] = useState(false);

  const start = useCallback(() => {
    const v = ref.current;
    if (!v) return;
    wanted.current = true;
    v.muted = true;
    v.defaultMuted = true;
    v.playsInline = true;
    if (v.preload !== "auto") v.preload = "auto";
    // A link that failed (expired, or gone): fresh links are fetched; nothing to play now.
    if (v.error || v.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) {
      setLoading(true);
      onBroken?.();
      return;
    }
    if (v.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) setLoading(true);
    void v.play().catch((error: unknown) => {
      // AbortError: the pointer left before it started. Anything else: try once more, muted.
      if ((error as { name?: string })?.name === "AbortError" || !wanted.current) return;
      v.muted = true;
      void v.play().catch(() => undefined);
    });
  }, [onBroken]);

  const stop = useCallback(() => {
    wanted.current = false;
    setLoading(false);
    ref.current?.pause();
  }, []);

  return {
    ref,
    cardHandlers: {
      onPointerEnter: () => start(),
      onPointerLeave: () => stop(),
      onFocus: () => start(),
      onBlur: () => stop(),
    },
    loading,
    videoHandlers: {
      onError: () => {
        setLoading(false);
        onBroken?.();
      },
      onWaiting: () => wanted.current && setLoading(true),
      onPlaying: () => setLoading(false),
      // Fresh links arrived (or it finished buffering) while the pointer is still on the card: play.
      onCanPlay: () => {
        const v = ref.current;
        if (wanted.current && v?.paused) void v.play().catch(() => undefined);
      },
    },
  };
}

/** A first frame for Safari, which otherwise shows black until a video plays. */
export function firstFrameSrc(url: string): string {
  return url.includes("#") ? url : `${url}#t=0.1`;
}
