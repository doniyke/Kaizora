"use client";

import Link from "next/link";
import { ArrowRight, BrainCircuit, Megaphone, Store, Sparkles } from "lucide-react";
import { openAuth } from "../AuthModal";
import { savePending } from "@/lib/landingPending";
import { DECISION_LAYER_WELCOME_TRIGGER_KEY } from "../../siteNav";

type Card = {
  id?: string;
  key: string;
  title: string;
  text: string;
  cta: string;
  href: string;
  icon: typeof Store;
  gated: boolean;
  visual: React.ReactNode;
};

const bar = (label: string, value: number) => (
  <div key={label} className="flex items-center gap-2 text-[11px]">
    <span className="w-14 text-gray-400">{label}</span>
    <span className="h-1.5 flex-1 rounded-full bg-white/[0.08] overflow-hidden">
      <span className="block h-full rounded-full bg-gradient-to-r from-rose-600 to-rose-400" style={{ width: `${value}%` }} />
    </span>
  </div>
);

const CARDS: Card[] = [
  {
    id: "decision",
    key: "decision-layer",
    title: "Decision Layer",
    text: "Know if a video is ready before you post it. It scores the clip, shows what is weak, like lip sync, and sends the fix to the Remix Studio in one click.",
    cta: "Check a video",
    href: "/decision-layer",
    icon: BrainCircuit,
    gated: true,
    visual: (
      <div className="w-full max-w-[220px] space-y-2.5">
        <div className="flex items-center gap-3">
          <span className="grid place-items-center w-12 h-12 rounded-full border-[3px] border-rose-500/80 text-[13px] font-semibold text-white">84</span>
          <span>
            <span className="block text-[12px] font-medium text-white">Almost there</span>
            <span className="block text-[11px] text-gray-400">One fix to ready</span>
          </span>
        </div>
        {bar("Hook", 88)}
        {bar("Lip sync", 52)}
        {bar("Sound", 76)}
      </div>
    ),
  },
  {
    key: "campaigns",
    title: "Campaigns",
    text: "Post a campaign and get the videos back: from creators you hire, or made by the Kaizora Agent.",
    cta: "Start a campaign",
    href: "/campaigns",
    icon: Megaphone,
    gated: true,
    visual: (
      <div className="w-full max-w-[230px] rounded-xl border border-white/10 bg-[#0f0f11] p-3 space-y-2">
        <p className="text-[12px] font-medium text-white">Skincare launch</p>
        <p className="text-[11px] text-gray-400">3 UGC videos · 9:16 · 15 s</p>
        <div className="flex items-center gap-1.5 pt-1">
          <span className="rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-gray-300">Creators</span>
          <span className="text-[10px] text-gray-400">or</span>
          <span className="flex items-center gap-1 rounded-md bg-rose-600/20 px-1.5 py-0.5 text-[10px] text-rose-200">
            <Sparkles className="w-2.5 h-2.5" aria-hidden /> Agent
          </span>
        </div>
      </div>
    ),
  },
  {
    key: "sell",
    title: "Sell your work",
    text: "List what you make on the Marketplace. You set the price and the license, and you earn when others buy or remix it.",
    cta: "Open the Marketplace",
    href: "/marketplace",
    icon: Store,
    gated: false,
    visual: (
      <div className="w-full max-w-[220px] rounded-xl border border-white/10 bg-[#0f0f11] p-3">
        <div className="flex items-center justify-between">
          <span className="text-[12px] font-medium text-white">Your video</span>
          <span className="text-[13px] font-semibold text-white">$12.00</span>
        </div>
        <p className="mt-1 text-[11px] text-gray-400">Commercial license · remix allowed</p>
        <span className="mt-2.5 block h-7 rounded-md bg-white/[0.08] text-center text-[11px] leading-7 text-white">List it</span>
      </div>
    ),
  },
];

/**
 * The rest of Kaizora, previewed at the bottom of the landing page (Davis 2026-11-21: "figure out how
 * to add marketplace and … previews at the bottom"). A visitor who opens one that needs an account
 * is asked to sign up first, then taken there.
 */
export default function MoreFromKaizora({ signedIn }: { signedIn: boolean }) {
  return (
    <section aria-labelledby="more-title">
      <div className="mb-4">
        <h3 id="more-title" className="text-lg sm:text-xl font-semibold tracking-tight text-white">More in Kaizora</h3>
        <p className="mt-0.5 text-[13px] text-gray-400">Check a video before it goes out, run a campaign, or sell what you make.</p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {CARDS.map((c) => {
          const Icon = c.icon;
          return (
            <Link
              key={c.key}
              id={c.id}
              href={c.href}
              onClick={(e) => {
                if (!signedIn && c.gated) {
                  e.preventDefault();
                  savePending(window.localStorage, { next: c.href });
                  openAuth({ title: "Sign up free to continue", reason: `${c.title} needs a Kaizora account. Sign up free, or sign in.` });
                  return;
                }
                if (c.key === "decision-layer") {
                  try {
                    sessionStorage.setItem(DECISION_LAYER_WELCOME_TRIGGER_KEY, "1");
                  } catch {}
                }
              }}
              className="group scroll-mt-20 flex flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#121214] shadow-[0_14px_36px_rgba(0,0,0,0.4)] hover:border-rose-500/50 transition-colors duration-300"
            >
              <div className="relative grid h-44 place-items-center overflow-hidden border-b border-white/[0.06] bg-[radial-gradient(circle_at_30%_20%,rgba(244,63,94,0.16),transparent_60%)] px-6">
                {c.visual}
                <span className="absolute right-3 top-3 text-[10px] uppercase tracking-wider text-gray-400">Example</span>
              </div>
              <div className="flex flex-1 flex-col p-4">
                <p className="flex items-center gap-2 text-[15px] font-semibold text-white">
                  <Icon className="w-4 h-4 text-rose-400" aria-hidden /> {c.title}
                </p>
                <p className="mt-1.5 flex-1 text-[13px] leading-relaxed text-gray-400">{c.text}</p>
                <span className="mt-3 flex items-center gap-1.5 text-[13px] font-medium text-rose-300 group-hover:text-rose-200">
                  {c.cta} <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
                </span>
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
