"use client";

import Link from "next/link";
import { motion } from "framer-motion";
import {
  ArrowUpRight,
  BadgeDollarSign,
  Compass,
  Gauge,
  ShieldCheck,
  Store,
  Wand2,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

// Same key the Navbar and DecisionLayerCta use to make /decision-layer show
// its welcome step on arrival.
const DECISION_LAYER_WELCOME_TRIGGER_KEY = "kz_decision_layer_welcome_trigger";

type Item = {
  icon: LucideIcon;
  title: string;
  body: string;
  link?: { label: string; href: string; onSelect?: () => void };
};

type Panel = { eyebrow: string; items: Item[] };

/** Left of the Orb: what a creator can actually do on Kaizora. */
export const LEFT_PANEL: Panel = {
  eyebrow: "What you can do here",
  items: [
    {
      icon: Gauge,
      title: "Know what's worth listing",
      body: "The Decision Layer scores an asset on technical, creative and market readiness, then guides how to price it.",
      link: {
        label: "Try the Decision Layer",
        href: "/decision-layer",
        onSelect: () => {
          if (typeof window !== "undefined") {
            sessionStorage.setItem(DECISION_LAYER_WELCOME_TRIGGER_KEY, "1");
          }
        },
      },
    },
    {
      icon: Store,
      title: "Sell what you've already made",
      body: "Unused generations, outtakes and finished drops become a catalog other creators can license.",
    },
    {
      icon: Wand2,
      title: "Remix anything you buy",
      body: "Take any asset into the Remix Studio and rebuild it — new look, new cut, new use.",
    },
    {
      icon: BadgeDollarSign,
      title: "Keep 85% of every sale",
      body: "You set the price. Earnings pay out straight to your Stripe account.",
    },
  ],
};

/** Right of the Orb: the cost story and the trust story. */
export const RIGHT_PANEL: Panel = {
  eyebrow: "Free to list",
  items: [
    {
      icon: Store,
      title: "It's free to list in the Marketplace",
      body: "No upload fees and no subscription to sell. Kaizora only takes a share once an asset sells.",
      link: { label: "See Marketplace details", href: "/how-it-works" },
    },
    {
      icon: ShieldCheck,
      title: "Every sale ships with a license",
      body: "Buyers get clear rights in writing, and your terms travel with the file.",
      link: { label: "Read the licensing guide", href: "/licensing-guide" },
    },
    {
      icon: Compass,
      title: "Browse before you spend",
      body: "The whole marketplace is open to explore — filter by model, style and format first.",
      link: { label: "Open the Marketplace", href: "/marketplace" },
    },
  ],
};

export default function HeroSideCopy({
  panel,
  align,
  className = "",
  delay = 0,
}: {
  panel: Panel;
  /** "right" mirrors the layout so the column reads toward the Orb. */
  align: "left" | "right";
  className?: string;
  delay?: number;
}) {
  const mirrored = align === "right";

  return (
    <motion.div
      initial={{ opacity: 0, x: mirrored ? 24 : -24 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.8, ease: "easeOut", delay }}
      className={`flex flex-col gap-8 ${mirrored ? "xl:text-left" : "xl:text-right"} ${className}`}
    >
      <p className="text-[10px] tracking-[0.35em] text-[#ff3344]/80 uppercase">
        {panel.eyebrow}
      </p>

      {panel.items.map((item) => {
        const Icon = item.icon;
        return (
          <div key={item.title} className="flex flex-col gap-2">
            <div
              className={`flex items-center gap-3 ${
                mirrored ? "" : "xl:flex-row-reverse"
              }`}
            >
              <span className="shrink-0 w-9 h-9 rounded-xl flex items-center justify-center bg-[#ff3344]/10 border border-[#ff3344]/40">
                <Icon className="w-4 h-4 text-[#ff3344]" strokeWidth={1.8} />
              </span>
              <h2 className="font-display font-bold text-base sm:text-lg text-white leading-snug">
                {item.title}
              </h2>
            </div>
            <p className="text-sm leading-relaxed text-zinc-400">{item.body}</p>
            {item.link && (
              <Link
                href={item.link.href}
                onClick={item.link.onSelect}
                className={`inline-flex items-center gap-1 text-xs font-semibold text-[#ff3344] hover:text-white transition-colors ${
                  mirrored ? "" : "xl:flex-row-reverse xl:self-end"
                }`}
              >
                {item.link.label}
                <ArrowUpRight className="w-3.5 h-3.5" strokeWidth={2} />
              </Link>
            )}
          </div>
        );
      })}
    </motion.div>
  );
}
