"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { agencyFetch } from "@/lib/agency/client";
import { EmptyState, Notice, Panel, Pill, secondaryButtonClass } from "@/app/campaigns/ui";

interface Job {
  id: string;
  name: string;
  status: string;
  status_label: string;
  due_date: string | null;
  hired_at: string | null;
  delivered_at: string | null;
  brand: string | null;
}

export default function CreatorJobsPage() {
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    agencyFetch<{ jobs: Job[] }>("/api/creator/briefs")
      .then((data) => setJobs(data.jobs))
      .catch((err: Error) => setError(err.message));
  }, []);

  const active = (jobs ?? []).filter((job) => ["in_production", "delivering"].includes(job.status));
  const done = (jobs ?? []).filter((job) => !active.includes(job));

  return (
    <div className="space-y-4 p-4 md:space-y-6 md:p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl md:text-4xl font-semibold tracking-tight">Jobs</h1>
          <p className="mt-1 text-sm text-gray-400">Campaigns you were hired for: deliver, take feedback, get paid on approval.</p>
        </div>
        <Link href="/creator/briefs" className={secondaryButtonClass}>
          Briefs
        </Link>
      </header>
      {error && <Notice tone="error">{error}</Notice>}
      {!jobs ? (
        <Skeleton className="h-40 w-full bg-white/10" />
      ) : jobs.length === 0 ? (
        <EmptyState title="No jobs yet">When a brand hires you, the job shows up here with its brief and deliverables.</EmptyState>
      ) : (
        <>
          <Panel title="In progress">
            {active.length === 0 ? (
              <p className="text-sm text-gray-400">Nothing in progress.</p>
            ) : (
              <JobList jobs={active} />
            )}
          </Panel>
          {done.length > 0 && (
            <Panel title="Done">
              <JobList jobs={done} />
            </Panel>
          )}
        </>
      )}
    </div>
  );
}

function JobList({ jobs }: { jobs: Job[] }) {
  return (
    <ul className="divide-y divide-white/5">
      {jobs.map((job) => (
        <li key={job.id}>
          <Link href={`/creator/jobs/${job.id}`} className="flex flex-wrap items-center justify-between gap-2 py-3 hover:bg-white/[0.02]">
            <span>
              <span className="block text-sm text-white">{job.name}</span>
              <span className="text-xs text-gray-500">{[job.brand, job.due_date ? `due ${job.due_date}` : null].filter(Boolean).join(" · ")}</span>
            </span>
            <Pill tone={job.status === "in_production" ? "warn" : job.status === "cancelled" ? "bad" : "good"}>{job.status_label}</Pill>
          </Link>
        </li>
      ))}
    </ul>
  );
}
