"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CheckCircle2, Clock, GraduationCap } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { agencyFetch } from "@/lib/agency/client";
import { ROLE_LABELS } from "@/lib/enterprise/teamRules";
import { Notice, Panel } from "../ui";

interface ModuleCard {
  key: string;
  title: string;
  summary: string;
  minutes: number;
  recommended: boolean;
  progress: { lessons_done: number; lessons: number; quiz_score: number | null; complete: boolean };
}

interface LearnData {
  modules: ModuleCard[];
  team: Array<{ user_id: string; email: string; role: keyof typeof ROLE_LABELS; complete: number }> | null;
  total: number;
}

export default function LearnPage() {
  const [data, setData] = useState<LearnData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    agencyFetch<LearnData>("/api/agency/learn")
      .then(setData)
      .catch((err: Error) => setError(err.message));
  }, []);
  if (error) return <Notice tone="error">{error}</Notice>;
  if (!data) return <Skeleton className="h-96 w-full bg-white/10" />;
  const complete = data.modules.filter((m) => m.progress.complete).length;
  const ordered = [...data.modules].sort((a, b) => Number(b.recommended) - Number(a.recommended));

  return (
    <div className="space-y-4 md:space-y-6">
      <section className="rounded-2xl border border-white/[0.06] bg-[#121214] p-5 md:p-6">
        <p className="flex items-center gap-2 text-[12px] uppercase tracking-[0.2em] text-gray-400">
          <GraduationCap className="h-4 w-4" aria-hidden /> Training
        </p>
        <h2 className="mt-2 text-2xl font-semibold text-white">Learn the workspace in under an hour</h2>
        <p className="mt-2 max-w-2xl text-[13px] text-gray-400">Short lessons, each with a step to try in your own workspace, and a quick quiz at the end of every module. The ones for your role come first.</p>
        <div className="mt-4 h-2 max-w-md overflow-hidden rounded-full bg-white/[0.06]" role="img" aria-label={`${complete} of ${data.total} modules complete`}>
          <div className="h-full bg-emerald-400" style={{ width: `${(complete / data.total) * 100}%` }} />
        </div>
        <p className="mt-2 text-[12px] text-gray-400">
          {complete} of {data.total} modules complete
        </p>
      </section>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 md:gap-4">
        {ordered.map((m) => (
          <Link key={m.key} href={`/agency/learn/${m.key}`} className="flex flex-col rounded-2xl border border-white/[0.06] bg-[#121214] p-5 transition-colors hover:border-white/20">
            <div className="flex items-start justify-between gap-2">
              <p className="text-[15px] font-semibold text-white">{m.title}</p>
              {m.progress.complete && <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-300" aria-label="Complete" />}
            </div>
            <p className="mt-1 flex-1 text-[13px] text-gray-400">{m.summary}</p>
            <p className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-gray-400">
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" aria-hidden /> {m.minutes} min
              </span>
              <span>
                {m.progress.lessons_done}/{m.progress.lessons} lessons
              </span>
              {m.progress.quiz_score !== null && <span>quiz {m.progress.quiz_score}%</span>}
              {m.recommended && !m.progress.complete && <span className="text-rose-200">for your role</span>}
            </p>
          </Link>
        ))}
      </div>

      {data.team && data.team.length > 0 && (
        <Panel title="Your team's training" description="Modules each person has completed (every lesson done and the quiz passed).">
          <ul className="divide-y divide-white/[0.06]">
            {data.team.map((p) => (
              <li key={p.user_id} className="flex items-center gap-3 py-2.5 text-[13px]">
                <span className="min-w-0 flex-1 truncate text-white">{p.email}</span>
                <span className="text-gray-400">{ROLE_LABELS[p.role] ?? p.role}</span>
                <span className="w-28 text-right tabular-nums text-gray-200">
                  {p.complete} of {data.total}
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
