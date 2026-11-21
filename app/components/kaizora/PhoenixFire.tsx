"use client";

// The landing page's icon animation: a phoenix of fire, in HD (Charles 2026-11-21, with his thumbnail: "The
// fire phoenix in this thumbnail is what I was referring to as the icon animation"). A looping clip on pure
// black, in screen blend so only the fire shows on the stage; the still frame for anyone who asks for less
// motion. Until the clip is made (lib/brandAssets.ts), the animated logo mark stands in.

import { useSyncExternalStore } from "react";
import PhoenixMark from "./PhoenixMark";
import { PHOENIX_FIRE } from "@/lib/brandAssets";

const QUERY = "(prefers-reduced-motion: reduce)";
const watch = (onChange: () => void) => {
  const m = window.matchMedia(QUERY);
  m.addEventListener("change", onChange);
  return () => m.removeEventListener("change", onChange);
};

export default function PhoenixFire({ size = 200, fallbackSize = 76 }: { size?: number; fallbackSize?: number }) {
  const still = useSyncExternalStore(watch, () => window.matchMedia(QUERY).matches, () => false);
  if (!PHOENIX_FIRE.ready) return <PhoenixMark size={fallbackSize} />;
  return (
    <span aria-hidden data-phoenix-fire className="relative inline-block" style={{ width: size, height: size }}>
      {still ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={PHOENIX_FIRE.poster} alt="" className="h-full w-full object-contain mix-blend-screen" />
      ) : (
        <video
          src={PHOENIX_FIRE.video}
          poster={PHOENIX_FIRE.poster}
          autoPlay
          loop
          muted
          playsInline
          preload="auto"
          className="h-full w-full object-contain mix-blend-screen"
        />
      )}
    </span>
  );
}
