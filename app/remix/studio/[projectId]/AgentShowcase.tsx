"use client";

import { useEffect, useState } from "react";
import { ScanFace, ClipboardList, Clapperboard, ShieldCheck } from "lucide-react";
import { remixFetch } from "@/lib/remix/clientApi";
import type { AgentStats } from "@/lib/remix/agentStatsRules";

/**
 * The agent, front and centre (Charles 2026-11-09: "this is an agent powered
 * studio, it should look and feel like that"). Everything said here is what
 * the agent really does; the numbers are the creator's own, never made up.
 */

/** Above the heading: who does the work. */
export function AgentBadge() {
  return (
    <div className="mb-3 flex w-fit items-center gap-2.5 rounded-full border border-white/[0.08] bg-[#141416] py-1 pl-1 pr-3.5">
      <span className="relative grid place-items-center w-7 h-7 rounded-full bg-[#1d1d20]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.png" alt="" className="w-5 h-5 object-contain" />
        <span aria-hidden className="kz-live absolute -right-0.5 -bottom-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-[#141416]" />
      </span>
      <span className="text-[12px] text-white font-medium">Kaizora Agent</span>
      <span className="hidden sm:inline text-[12px] text-gray-400">ready · plans, builds and checks every ad</span>
      <span className="sm:hidden text-[12px] text-gray-400">ready</span>
    </div>
  );
}

const STEPS = [
  { icon: ScanFace, title: "Reads your files", text: "Learns each face, product, logo and voice from your elements & characters." },
  { icon: ClipboardList, title: "Plans every shot", text: "Writes the shots and picks the shape, length and model that fit your budget." },
  { icon: Clapperboard, title: "Builds it", text: "Makes every shot with your characters and products kept the same." },
  { icon: ShieldCheck, title: "Checks and fixes", text: "Scores the result against your files and redoes weak parts before you see it." },
] as const;

function useAgentStats(active: boolean): AgentStats | null {
  const [stats, setStats] = useState<AgentStats | null>(null);
  useEffect(() => {
    if (!active) return;
    remixFetch<{ stats: AgentStats }>("/api/remix/agent-stats")
      .then((r) => setStats(r.stats))
      .catch(() => setStats(null));
  }, [active]);
  return stats;
}

/** How the agent works (the step it is "on" moves along), and its real track record for this creator. */
export function AgentPipeline({ active }: { active: boolean }) {
  const stats = useAgentStats(active);
  const [on, setOn] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setOn((i) => (i + 1) % STEPS.length), 2200);
    return () => clearInterval(t);
  }, []);

  const record = stats && stats.made > 0
    ? [
        { value: String(stats.made), label: stats.made === 1 ? "version made" : "versions made" },
        stats.averageMatch !== null ? { value: `${stats.averageMatch}/100`, label: "average match to your files" } : null,
        { value: String(stats.autoFixes), label: stats.autoFixes === 1 ? "redo done on its own" : "redos done on its own" },
        stats.medianMinutes !== null ? { value: `~${stats.medianMinutes} min`, label: "typical build time" } : null,
      ].filter((x): x is { value: string; label: string } => x !== null)
    : [];

  return (
    <section aria-label="How your agent works" className="rounded-2xl border border-white/[0.06] bg-[#111113] p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-[13px] font-medium text-white">Your agent does the whole job</h3>
        <p className="text-[12px] text-gray-400">You describe it. It handles the rest, and you only pay for what it makes.</p>
      </div>
      <ol className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        {STEPS.map((s, i) => {
          const Icon = s.icon;
          const lit = i === on;
          return (
            <li
              key={s.title}
              className={`relative rounded-xl border p-3.5 transition-[border-color,background-color] duration-500 ${
                lit ? "border-rose-500/50 bg-rose-500/[0.06]" : "border-white/[0.06] bg-[#151517]"
              }`}
            >
              <div className="mb-2.5 flex items-center gap-2">
                <span className={`grid place-items-center w-7 h-7 rounded-lg transition-colors duration-500 ${lit ? "bg-rose-600 text-white" : "bg-white/[0.06] text-gray-300"}`}>
                  <Icon className="w-3.5 h-3.5" aria-hidden />
                </span>
                <span className="text-[11px] tabular-nums text-gray-400">Step {i + 1}</span>
              </div>
              <p className="text-[13px] font-medium text-white">{s.title}</p>
              <p className="mt-1 text-[12px] leading-relaxed text-gray-400">{s.text}</p>
            </li>
          );
        })}
      </ol>
      {record.length > 0 && (
        <div className="mt-4 border-t border-white/[0.06] pt-4">
          <p className="mb-2.5 text-[11px] uppercase tracking-wider text-gray-400">Your agent so far</p>
          <dl className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {record.map((r) => (
              <div key={r.label}>
                <dt className="sr-only">{r.label}</dt>
                <dd className="text-[20px] font-semibold tabular-nums text-white">{r.value}</dd>
                <dd className="text-[12px] text-gray-400">{r.label}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </section>
  );
}
