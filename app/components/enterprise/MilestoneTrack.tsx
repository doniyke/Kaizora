"use client";

import { Check } from "lucide-react";
import type { Milestone } from "@/lib/enterprise/homeRules";

/**
 * A campaign's five milestones as a track: done ones checked, the current one lit, the rest ahead.
 * Used on the Enterprise home and in the demo.
 */
export default function MilestoneTrack({ milestones, compact = false }: { milestones: Milestone[]; compact?: boolean }) {
  const current = milestones.find((m) => m.state === "current");
  return (
    <div>
      <ol className="flex items-center" aria-label={`Milestones${current ? `: now at ${current.label}` : ""}`}>
        {milestones.map((m, index) => (
          <li key={m.key} className={`flex items-center ${index < milestones.length - 1 ? "flex-1" : ""}`}>
            <span className="relative flex flex-col items-center">
              <span
                className={`relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold transition-colors duration-500 ${
                  m.state === "done"
                    ? "border-white bg-white text-black"
                    : m.state === "current"
                      ? "border-rose-500 bg-rose-600/20 text-white"
                      : "border-white/15 text-gray-500"
                }`}
              >
                {m.state === "current" && <span className="absolute inset-0 animate-ping rounded-full border border-rose-500/60 motion-reduce:hidden" aria-hidden />}
                {m.state === "done" ? <Check className="h-3.5 w-3.5" aria-hidden /> : index + 1}
                <span className="sr-only">
                  {m.label}: {m.state === "done" ? "done" : m.state === "current" ? "in progress" : "next"}
                </span>
              </span>
              {!compact && (
                <span
                  className={`absolute top-7 whitespace-nowrap text-[11px] ${m.state === "current" ? "font-medium text-white" : m.state === "done" ? "text-gray-300" : "text-gray-500"}`}
                  aria-hidden
                >
                  {m.label}
                </span>
              )}
            </span>
            {index < milestones.length - 1 && (
              <span className={`mx-1 h-px flex-1 transition-colors duration-500 ${m.state === "done" ? "bg-white/60" : "bg-white/10"}`} aria-hidden />
            )}
          </li>
        ))}
      </ol>
      {!compact && <div className="h-6" aria-hidden />}
    </div>
  );
}
