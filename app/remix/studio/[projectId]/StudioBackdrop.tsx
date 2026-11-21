"use client";

import { useEffect, useRef } from "react";

/**
 * The studio's stage, also behind the landing page: a near-black stage whose dot grid only the pointer
 * brings out (Charles 2026-11-21: "The background needs to be the same as Wonderclip but our colors…
 * the dots are not packed close enough together and the background should appear almost black until
 * you hover and then you see the faint dots"). Never blocks a click. (The fire phoenix was removed from
 * here: Charles 2026-11-10, "Remove the Phoenix"; it lives on the landing page's mark instead.)
 */
// The logo's red, lightened toward white (Charles 2026-11-10: "lighten the background dots up by 20%").
const DOTS = "radial-gradient(rgba(232,72,116,0.95) 1px, transparent 1.1px)";
/** Packed close, like WonderClip's. */
const GRID = "14px 14px";
export const STAGE_BG = "#08080a";

export default function StudioBackdrop({ fixed = false }: { fixed?: boolean }) {
  const lit = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = lit.current;
    if (!el) return;
    let frame = 0;
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const r = el.getBoundingClientRect();
        el.style.setProperty("--mx", `${e.clientX - r.left}px`);
        el.style.setProperty("--my", `${e.clientY - r.top}px`);
        el.style.opacity = "1";
      });
    };
    const leave = () => { el.style.opacity = "0"; };
    window.addEventListener("pointermove", move, { passive: true });
    document.documentElement.addEventListener("pointerleave", leave);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      document.documentElement.removeEventListener("pointerleave", leave);
    };
  }, []);

  const spot = "radial-gradient(circle 280px at var(--mx) var(--my), rgba(0,0,0,0.6) 0%, rgba(0,0,0,0.28) 45%, transparent 100%)";

  return (
    <div aria-hidden className={`pointer-events-none ${fixed ? "fixed" : "absolute"} inset-0 overflow-hidden`} style={{ background: STAGE_BG }}>
      {/* Almost black at rest: the grid is only just there… */}
      <div className="absolute inset-0 opacity-[0.07]" style={{ backgroundImage: DOTS, backgroundSize: GRID }} />
      {/* …and faint dots come out around the pointer. */}
      <div
        ref={lit}
        data-cursor-light
        className="absolute inset-0 opacity-0 transition-opacity duration-500"
        style={{
          backgroundImage: DOTS,
          backgroundSize: GRID,
          maskImage: spot,
          WebkitMaskImage: spot,
        }}
      />
    </div>
  );
}
