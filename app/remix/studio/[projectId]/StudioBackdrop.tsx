"use client";

import { useEffect, useRef } from "react";

/**
 * The studio's stage (Charles 2026-11-09, from his reference): a dark stage
 * whose dot grid the cursor brings out, soft light around the pointer, the
 * rest barely there, never blocking a click. (The fire phoenix was removed:
 * Charles 2026-11-10, "Remove the Phoenix".)
 */
// The logo's red (Charles 2026-11-09), lightened 20% toward white (Charles 2026-11-10: "lighten the background dots up by 20%").
const DOTS = "radial-gradient(rgba(225,61,107,0.95) 1.3px, transparent 1.3px)";

export default function StudioBackdrop() {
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

  const spot = "radial-gradient(circle 300px at var(--mx) var(--my), #000 0%, rgba(0,0,0,0.6) 50%, transparent 100%)";

  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden bg-[#0c0c0e]">
      {/* The grid, barely there everywhere… */}
      <div className="absolute inset-0 opacity-[0.4]" style={{ backgroundImage: DOTS, backgroundSize: "22px 22px" }} />
      {/* …and brought out around the cursor. */}
      <div
        ref={lit}
        data-cursor-light
        className="absolute inset-0 opacity-0 transition-opacity duration-500"
        style={{
          backgroundImage: DOTS,
          backgroundSize: "22px 22px",
          maskImage: spot,
          WebkitMaskImage: spot,
        }}
      />
    </div>
  );
}
