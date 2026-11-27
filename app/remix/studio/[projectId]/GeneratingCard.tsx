"use client";

import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import type { Job } from "./types";
import { TIME_CAP_NOTE } from "@/lib/remix/timeCapRules";

// No Stop button, on staging either (Davis 2026-11-21: "remember to remove the stop button in the remix
// studio"): a generation runs to its end or to its time cap, which refunds the credits (TIME_CAP_NOTE).

// The agent's own steps, shown live. A job exists only after the agent has read the
// files and planned, so those two are always done here (true, not decoration).
const STEPS: Array<{ key: string; label: string; statuses: readonly Job["status"][] }> = [
  { key: "read", label: "Read your elements & characters", statuses: [] },
  { key: "plan", label: "Planned the shots", statuses: [] },
  { key: "make", label: "Generating", statuses: ["queued", "running"] },
  { key: "check", label: "Checking the match to your elements & characters", statuses: ["checking"] },
  { key: "fix", label: "Fixing weak parts", statuses: ["correcting"] },
];

/** After the video is made, for a Decision Layer clip whose lips were off (handOffSyncRules.ts). */
const LIPS_STEP: (typeof STEPS)[number] = { key: "lips", label: "Fixing the lip sync: the finished video opens here", statuses: [] };

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/**
 * The canvas while a remix runs: a frosted-glass card with a moving shine, the
 * real step the job is on, and the time so far. The job runs on the server, so
 * the creator can leave and come back.
 */
export default function GeneratingCard({ job, fixingLips = false }: { job: Job; fixingLips?: boolean }) {
  const startedAt = job.created_at ? new Date(job.created_at).getTime() : null;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const elapsed = startedAt ? Math.max(0, Math.round((now - startedAt) / 1000)) : null;
  // A lip sync hand-off: the video is made and its lips are being redrawn, the last step before it shows.
  const all = fixingLips ? [...STEPS, LIPS_STEP] : STEPS;
  const current = fixingLips ? all.indexOf(LIPS_STEP) : STEPS.findIndex((s) => s.statuses.includes(job.status));
  // The improve step only shows once a retry is actually running.
  const steps = all.filter((s) => s.key !== "fix" || job.status === "correcting" || job.auto_retries_used > 0);

  return (
    <div role="status" aria-live="polite" className="relative h-full flex items-center justify-center p-6 overflow-hidden">
      <style>{`
        @keyframes remix-shine { 0% { transform: translateX(-120%) skewX(-20deg); } 100% { transform: translateX(320%) skewX(-20deg); } }
      `}</style>

      <div className="relative w-full max-w-sm overflow-hidden rounded-xl bg-[#151517] border border-white/10 px-6 py-7">
        {/* The moving shine. */}
        <div aria-hidden className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-white/[0.04] motion-safe:[animation:remix-shine_2.8s_ease-in-out_infinite]" />
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-white/10" />

        <div className="relative space-y-5">
          <div className="space-y-1 text-center">
            <p className="text-base font-semibold text-white">Kaizora Agent is {fixingLips ? "fixing the lip sync" : job.status === "correcting" ? "improving it" : "on it"}</p>
            {elapsed !== null && <p className="text-sm tabular-nums text-gray-200">Time so far {clock(elapsed)}</p>}
            {/* How long a clip edit usually takes, so it isn't stopped as "stuck" (Charles 2026-11-12). */}
            {job.status_detail?.startsWith("Editing every frame") && <p className="text-[12px] text-gray-400">{job.status_detail}</p>}
          </div>

          <ol className="space-y-2.5">
            {steps.map((s) => {
              const index = all.indexOf(s);
              const done = current > index;
              const active = current === index;
              return (
                <li key={s.key} className="flex items-center gap-2.5 text-xs">
                  <span
                    className={`flex items-center justify-center w-5 h-5 rounded-full  ${
                      done ? "bg-emerald-400/15 text-emerald-300" : active ? "bg-red-500/15 text-red-300" : "text-gray-400"
                    }`}
                  >
                    {done ? <Check className="w-3 h-3" /> : active ? <span className="w-1.5 h-1.5 rounded-full bg-red-400" /> : null}
                  </span>
                  <span className={active ? "text-white" : done ? "text-gray-300" : "text-gray-400"}>
                    {active && job.status_detail && s.key === "fix" ? job.status_detail : s.label}
                  </span>
                </li>
              );
            })}
          </ol>

          {!fixingLips && <p className="text-center text-[11px] leading-relaxed text-gray-400">{TIME_CAP_NOTE}</p>}

        </div>
      </div>
    </div>
  );
}
