"use client";

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Info } from "lucide-react";

/**
 * A note kept out of the way: a small ⓘ whose text floats in a tooltip on
 * hover or keyboard focus (tap on touch screens). It floats above the page
 * (fixed, clamped to the screen), so a panel edge or the screen edge never cuts it off. Used for explanations
 * and the honest limits the scope requires; consent text, prices, warnings and
 * errors are never put behind it.
 */
const TIP_WIDTH = 256;
const EDGE = 8;

export default function Hint({ children, label = "More info" }: { children: ReactNode; label?: string }) {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState<{ left: number; top?: number; maxHeight?: number }>({ left: 0, top: 0 });
  const anchor = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const id = useId();

  function show() {
    const r = anchor.current?.getBoundingClientRect();
    if (r) {
      const width = Math.min(TIP_WIDTH, window.innerWidth - 2 * EDGE);
      const left = Math.max(EDGE, Math.min(r.left, window.innerWidth - width - EDGE));
      setPos({ left, top: r.bottom + 6 });
    }
    setOpen(true);
  }
  const hide = () => !pinned && setOpen(false);

  // Once open and measured: below the icon if it fits, else above, else the side with more room (it scrolls).
  useLayoutEffect(() => {
    const r = anchor.current?.getBoundingClientRect();
    const el = tip.current;
    if (!open || !r || !el) return;
    const h = el.scrollHeight;
    const below = window.innerHeight - r.bottom - EDGE - 6;
    const above = r.top - EDGE - 6;
    // In the lower half of the screen it opens upwards, so it doesn't cover the controls under it.
    const preferAbove = r.top > window.innerHeight / 2;
    const next =
      preferAbove && h <= above
        ? { top: r.top - 6 - h, maxHeight: above }
        : h <= below
          ? { top: r.bottom + 6, maxHeight: below }
          : h <= above
            ? { top: r.top - 6 - h, maxHeight: above }
            : below >= above
            ? { top: r.bottom + 6, maxHeight: below }
            : { top: EDGE, maxHeight: above };
    if (Math.round(next.top) !== Math.round(pos.top ?? -1) || next.maxHeight !== pos.maxHeight) setPos((p) => ({ left: p.left, ...next }));
  }, [open, pos.top, pos.maxHeight]);

  return (
    <span ref={anchor} className="relative inline-flex align-middle" onMouseEnter={show} onMouseLeave={hide}>
      <button
        type="button"
        onFocus={show}
        onBlur={() => (setPinned(false), setOpen(false))}
        onClick={() => (pinned ? (setPinned(false), setOpen(false)) : (setPinned(true), show()))}
        onKeyDown={(e) => e.key === "Escape" && (setPinned(false), setOpen(false))}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        aria-label={label}
        className="inline-flex items-center p-0.5 text-gray-400 hover:text-gray-200 focus:outline-none focus-visible:text-white"
      >
        <Info className="w-3 h-3" />
      </button>
      {open && (
        <span
          id={id}
          role="tooltip"
          ref={tip}
          style={{ ...pos, width: `min(${TIP_WIDTH}px, calc(100vw - ${2 * EDGE}px))` }}
          className="fixed z-[70] overflow-y-auto px-3 py-2.5 rounded-lg bg-[#242428] border border-white/20 text-[12px] leading-snug text-gray-200 normal-case tracking-normal font-normal text-left whitespace-normal shadow-xl shadow-black/60"
        >
          {children}
        </span>
      )}
    </span>
  );
}
