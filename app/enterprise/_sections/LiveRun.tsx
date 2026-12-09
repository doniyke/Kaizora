"use client";

// The hero's sample campaign, playing on a loop: the same matching, pricing and negotiation code the product runs
// (lib/enterprise/demoCampaign.ts), on sample creators, labeled as a sample.

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Bot, CalendarClock, CheckCircle2, FileText, Handshake, Users } from "lucide-react";
import MilestoneTrack from "@/app/components/enterprise/MilestoneTrack";
import { DEMO_BRAND, DEMO_BRIEF, DEMO_BUDGET, runDemo } from "@/lib/enterprise/demoCampaign";
import { formatUsd, type CampaignStatus } from "@/lib/campaigns/catalog";
import { milestones } from "@/lib/enterprise/homeRules";
import { useReducedMotion } from "./useReducedMotion";

type Beat = { status: CampaignStatus; who: string; icon: typeof Bot; text: string; bubble?: "brand" | "creator" };

const STEP_MS = 2200;

export default function LiveRun() {
  const beats = useMemo<Beat[]>(() => {
    const run = runDemo(DEMO_BUDGET.default_cents, new Date("2026-04-01T12:00:00Z"));
    const best = run.scores.find((s) => s.shortlisted && s.result.eligible);
    const deal = run.deals.find((d) => d.creator.user_id === best?.creator.user_id) ?? run.deals[0];
    const score = best && best.result.eligible ? best.result.score : null;
    const agreed = deal && (deal.outcome.status === "ready" || deal.outcome.status === "needs_creator") ? deal.outcome.price_cents : null;
    const talk = (deal?.messages ?? []).slice(0, 2);
    return [
      { status: "brief_review", who: "Brief agent", icon: FileText, text: `Wrote the brief in ${DEMO_BRAND}'s voice: ${run.pieces.length} short videos, due in ${DEMO_BRIEF.dueInDays} days.` },
      {
        status: "matching",
        who: "Matching agent",
        icon: Users,
        text: `Scored ${run.scores.length} creators against the brief.${best && score !== null ? ` Best fit: ${best.creator.name}, ${score}/100.` : ""}`,
      },
      ...talk.map((m): Beat => ({
        status: "choosing",
        who: m.from === "brand_agent" ? "Your agent" : `${deal!.creator.name.split(" ")[0]}'s agent`,
        icon: Handshake,
        text: m.text,
        bubble: m.from === "brand_agent" ? "brand" : "creator",
      })),
      { status: "in_production", who: "Your agent", icon: CheckCircle2, text: agreed !== null ? `Agreed at ${formatUsd(agreed)}. Hired. The payment is held until each piece is approved.` : "Hired and briefed." },
      { status: "delivering", who: "Check agent", icon: Bot, text: "TikTok video: vertical 9:16, sharp, clear sound, plays to the end. Passed to your team." },
      { status: "delivered", who: "Posting agent", icon: CalendarClock, text: "Approved. Scheduled for 17:00 on TikTok, Reels and Shorts, a day apart." },
    ];
  }, []);

  const still = useReducedMotion();
  // Opens on the brief, never an empty card, and loops back to it.
  const [playingStep, setStep] = useState(1);
  useEffect(() => {
    if (still) return;
    const timer = setInterval(() => setStep((s) => (s >= beats.length + 1 ? 1 : s + 1)), STEP_MS);
    return () => clearInterval(timer);
  }, [beats.length, still]);
  // With reduced motion asked for, the whole run is shown at once.
  const step = still ? beats.length : playingStep;

  const shown = beats.slice(0, Math.min(step, beats.length));
  const status: CampaignStatus = step > beats.length ? "completed" : shown[shown.length - 1]?.status ?? "drafting_brief";

  return (
    <div className="relative rounded-3xl border border-white/10 bg-[#0d0d0f]/90 p-4 shadow-2xl shadow-black/60 backdrop-blur md:p-5">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-[0.2em] text-gray-500">Sample campaign · live</p>
          <p className="truncate text-sm font-semibold text-white">{DEMO_BRIEF.campaign}</p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/10 px-2 py-0.5 text-[11px] text-gray-300">
          <span className="kz-live h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden /> Agents working
        </span>
      </div>
      <div className="mt-4">
        <MilestoneTrack milestones={milestones(status)} />
      </div>
      <ol className="mt-2 h-[300px] space-y-2.5 overflow-hidden" aria-live={still ? undefined : "polite"}>
        {shown.slice(-5).map((beat, index) => {
          const Icon = beat.icon;
          return (
            <li key={`${beat.who}-${index}-${beat.text.slice(0, 12)}`} className={`kz-rise flex gap-2.5 ${beat.bubble === "creator" ? "flex-row-reverse text-right" : ""}`}>
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-gray-300" aria-hidden>
                <Icon className="h-3.5 w-3.5" />
              </span>
              <div className={`min-w-0 max-w-[85%] rounded-2xl border px-3 py-2 ${beat.bubble === "brand" ? "border-white/15 bg-white/[0.07]" : "border-white/[0.06] bg-[#121214]"}`}>
                <p className="text-[11px] text-gray-500">{beat.who}</p>
                <p className="text-left text-[13px] leading-snug text-gray-100">{beat.text}</p>
              </div>
            </li>
          );
        })}
      </ol>
      <div className="mt-3 flex items-center justify-between gap-3 border-t border-white/[0.06] pt-3">
        <p className="text-[11px] text-gray-500">Real matching and pricing, sample creators.</p>
        <Link href="/enterprise/demo" className="inline-flex items-center gap-1 text-[12px] font-medium text-white hover:text-rose-200">
          Watch the full run <ArrowRight className="h-3.5 w-3.5" aria-hidden />
        </Link>
      </div>
    </div>
  );
}
