"use client";

import { useRef, useState } from "react";
import { motion } from "framer-motion";

/**
 * The magnetic pill link from the Base44 nav: the control drifts toward the
 * cursor while hovered and springs back on leave. Rendered as a <button> so it
 * can keep driving the Navbar's existing click handlers (auth-aware routing,
 * the Decision Layer welcome trigger) rather than being a bare anchor.
 */
export default function MagneticNavLink({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  const ref = useRef<HTMLButtonElement | null>(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });

  const handleMove = (e: React.MouseEvent<HTMLButtonElement>) => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = e.clientX - (rect.left + rect.width / 2);
    const y = e.clientY - (rect.top + rect.height / 2);
    setPos({ x: x * 0.4, y: y * 0.4 });
  };

  return (
    <motion.button
      ref={ref}
      onClick={onClick}
      onMouseMove={handleMove}
      onMouseLeave={() => setPos({ x: 0, y: 0 })}
      animate={{ x: pos.x, y: pos.y }}
      transition={{ type: "spring", stiffness: 150, damping: 15, mass: 0.6 }}
      className="relative cursor-pointer text-[9px] font-semibold tracking-wide text-zinc-300 hover:text-white transition-all duration-300 rounded-full border border-[#ff3344] h-7 px-3.5 flex items-center whitespace-nowrap hover:border-[#D90429] hover:bg-[#D90429]/10 hover:shadow-[0_0_14px_rgba(217,4,41,0.91),0_0_28px_rgba(217,4,41,0.46)]"
    >
      {label}
    </motion.button>
  );
}
