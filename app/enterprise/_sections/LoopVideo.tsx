"use client";

import { useEffect, useRef, useState } from "react";
import { Play } from "lucide-react";
import { useReducedMotion } from "./useReducedMotion";

/**
 * A muted looping video that plays only while it's on screen. With reduced motion asked for, it shows its
 * cover and plays when clicked.
 */
export default function LoopVideo({ src, poster, label, className = "" }: { src: string; poster?: string | null; label: string; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const reduce = useReducedMotion();
  // The browser refused to play it by itself: it waits for a click, like with reduced motion.
  const [refused, setRefused] = useState(false);
  const still = reduce || refused;
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const video = ref.current;
    if (!video || reduce) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) void video.play().catch(() => setRefused(true));
        else video.pause();
      },
      { threshold: 0.35 },
    );
    observer.observe(video);
    return () => observer.disconnect();
  }, [reduce]);

  return (
    <div className={`relative overflow-hidden bg-black ${className}`}>
      <video
        ref={ref}
        src={src}
        poster={poster ?? undefined}
        muted
        loop
        playsInline
        preload="metadata"
        aria-label={label}
        className="h-full w-full object-cover"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
      />
      {still && !playing && (
        <button
          type="button"
          onClick={() => void ref.current?.play()}
          className="absolute inset-0 flex items-center justify-center bg-black/30 text-white"
          aria-label={`Play ${label}`}
        >
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/15 backdrop-blur">
            <Play className="h-5 w-5" aria-hidden />
          </span>
        </button>
      )}
    </div>
  );
}
