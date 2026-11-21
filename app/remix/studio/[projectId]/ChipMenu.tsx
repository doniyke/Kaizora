"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";

type Option<T extends string | number> = { value: T | null; label: string; hint?: string };

/**
 * A compact setting chip with its own menu (in place of a native select): the
 * icon and the current value, a menu of choices, keyboard friendly (Esc closes).
 */
export default function ChipMenu<T extends string | number>({
  label,
  icon,
  value,
  options,
  onChange,
  up = true,
  named = false,
}: {
  label: string;
  icon: ReactNode;
  value: T | null;
  options: Option<T>[];
  onChange: (v: T | null) => void;
  /** Opens above the chip (the bar at the bottom) or below it (the start screen). */
  up?: boolean;
  /** Shows what it sets ("Length Auto"), where there is room: several chips on Auto read alike otherwise. */
  named?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);
  const current = options.find((o) => o.value === value) ?? options[0];

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}: ${current.label}`}
        onClick={() => setOpen((v) => !v)}
        className={`flex items-center gap-1.5 h-8 pl-2.5 pr-2 rounded-lg border text-[12px] transition-colors duration-200 ${
          open || value !== null ? "border-white/20 bg-white/[0.06] text-white" : "border-white/10 text-gray-300 hover:text-white hover:border-white/20"
        }`}
      >
        <span className="text-gray-400" aria-hidden>{icon}</span>
        {named && <span className="text-gray-400" aria-hidden>{label}</span>}
        <span>{current.label}</span>
        <ChevronDown className={`w-3.5 h-3.5 text-gray-400 transition-transform duration-200 ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open && (
        <ul
          role="listbox"
          aria-label={label}
          className={`kz-rise absolute left-0 z-30 min-w-[180px] ${up ? "bottom-full mb-2" : "top-full mt-2"} rounded-lg border border-white/10 bg-[#1c1c1f] p-1 shadow-[0_12px_32px_rgba(0,0,0,0.5)]`}
        >
          <li className="px-2.5 pt-1.5 pb-1 text-[11px] text-gray-400">{label}</li>
          {options.map((o) => {
            const on = o.value === value;
            return (
              <li key={String(o.value)}>
                <button
                  type="button"
                  role="option"
                  aria-selected={on}
                  onClick={() => {
                    onChange(o.value);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12px] transition-colors duration-150 ${
                    on ? "bg-white/[0.08] text-white" : "text-gray-300 hover:bg-white/[0.05] hover:text-white"
                  }`}
                >
                  <span className="flex-1">{o.label}</span>
                  {o.hint && <span className="text-[11px] text-gray-400">{o.hint}</span>}
                  {on && <Check className="w-3.5 h-3.5" aria-hidden />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
