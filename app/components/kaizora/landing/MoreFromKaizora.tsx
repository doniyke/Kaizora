"use client";

import Link from "next/link";
import { ArrowRight, BadgeCheck, BrainCircuit, Handshake, Megaphone, Store, Sparkles, UserRoundCheck, Wand2, Wallet } from "lucide-react";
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
    // Charles 2026-11-21: the Recycle, Remix, Resell line belongs on the Marketplace card.
    title: "Recycle. Remix. Resell.",
    text: "Bring back what you've already made, remix it into something new, and resell it on the Marketplace. You set the price and the license, and you earn when others buy or remix it.",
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
 * How briefs work for a creator (Charles 2026-11-21: "below these three cards there should be one big card
 * explaining the flow for briefs for creators. The width of the card should be the same as the other 3
 * combined"). The steps are the Campaigns flow as built: the campaign profile and its rates
 * (/creator/briefs/profile), the matching agent and the creator's own agent (lib/campaigns/agents.ts), 48
 * hours to say yes and payment held by KAIZORA (hiring.ts, payments.ts), the delivery checked and approved
 * (deliveries.ts), paid per approved piece and reviewed (payments.ts, reviews.ts).
 */
export const BRIEF_STEPS = [
  { icon: UserRoundCheck, title: "Set your profile", text: "Your niches, platforms and rates. Your agent never agrees less than you allow." },
  { icon: Handshake, title: "Get matched", text: "Brands' agents shortlist you for their briefs; your agent agrees the price within your rates." },
  { icon: BadgeCheck, title: "Say yes", text: "You have 48 hours to accept. The brand pays up front and KAIZORA holds it." },
  { icon: Wand2, title: "Make it", text: "Upload your video, or pick one you made in the Remix Studio. It's checked before the brand sees it." },
  { icon: Wallet, title: "Get paid", text: "The brand approves or asks for a change. Each approved piece pays you, and good reviews bring more briefs." },
] as const;

function BriefsForCreators({ signedIn }: { signedIn: boolean }) {
  const href = "/creator/briefs/profile";
  return (
    <section aria-labelledby="briefs-title" className="mt-4 overflow-hidden rounded-2xl border border-white/[0.1] bg-[#121214] shadow-[0_14px_36px_rgba(0,0,0,0.4)]">
      <div className="flex flex-col gap-4 border-b border-white/[0.06] bg-[radial-gradient(circle_at_15%_0%,rgba(244,63,94,0.16),transparent_55%)] p-5 sm:p-6 md:flex-row md:items-end md:justify-between">
        <div className="max-w-2xl">
          <p className="text-[11px] uppercase tracking-wider text-rose-300">For creators</p>
          <h3 id="briefs-title" className="mt-1 text-lg sm:text-xl font-semibold tracking-tight text-white">Briefs: brands pay you to make their ads</h3>
          <p className="mt-1.5 text-[13px] leading-relaxed text-gray-400">
            Brands post campaigns on Kaizora. Open your profile to briefs and their matching agents find you. You only ever work on what you said yes to, and the money is held before you start.
          </p>
        </div>
        <Link
          href={href}
          onClick={(e) => {
            if (signedIn) return;
            e.preventDefault();
            savePending(window.localStorage, { next: href });
            openAuth({ title: "Sign up free to get briefs", reason: "Set up your campaign profile once, and brands' agents start shortlisting you." });
          }}
          className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 self-start rounded-xl bg-rose-600 px-4 text-[13px] font-semibold text-white hover:bg-rose-500 md:self-auto"
        >
          Open my profile to briefs <ArrowRight className="h-3.5 w-3.5" aria-hidden />
        </Link>
      </div>
      <ol className="grid grid-cols-1 gap-px bg-white/[0.06] sm:grid-cols-2 lg:grid-cols-5">
        {BRIEF_STEPS.map((step, i) => {
          const Icon = step.icon;
          return (
            <li key={step.title} className="flex gap-3 bg-[#121214] p-4 lg:flex-col lg:gap-2.5 lg:p-5">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-300">
                <Icon className="h-4 w-4" aria-hidden />
              </span>
              <span>
                <span className="block text-[11px] tabular-nums text-gray-400">Step {i + 1}</span>
                <span className="block text-[14px] font-semibold text-white">{step.title}</span>
                <span className="mt-1 block text-[12.5px] leading-relaxed text-gray-400">{step.text}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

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
        <p className="mt-0.5 text-[13px] text-gray-400">Check a video before it goes out, run a campaign, resell what you make, or take briefs from brands.</p>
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
      <BriefsForCreators signedIn={signedIn} />
    </section>
  );
}
