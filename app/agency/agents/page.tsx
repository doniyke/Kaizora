"use client";

import Link from "next/link";
import { useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { useAgency } from "../context";
import { EmptyState, Notice, Panel, relativeTime } from "../ui";
import { AgentCard, StalledNotice, useAgents, type AgentKey } from "./useAgents";

const AGENT_FILTERS: Array<{ key: AgentKey | "all"; label: string }> = [
  { key: "all", label: "All agents" },
  { key: "import", label: "Import" },
  { key: "analysis", label: "Decision Layer" },
  { key: "audit", label: "Audit" },
  { key: "listing", label: "Listing" },
];

const RUNNING_VERBS: Record<string, string> = {
  connector_sync: "Listing files in",
  ingest_upload: "Importing",
  ingest_remote: "Copying in",
  unpack_archive: "Unpacking",
  analyze: "Analyzing",
  audit: "Auditing",
  auto_list: "Writing a listing for",
};

const TONE_STYLES = {
  ok: "text-gray-200",
  warn: "text-amber-200",
  error: "text-red-300",
};

export default function AgencyAgentsPage() {
  const { account } = useAgency();
  const { data, error, refresh } = useAgents();
  const [filter, setFilter] = useState<AgentKey | "all">("all");
  const [showRoutine, setShowRoutine] = useState(false);

  if (error && !data) return <Notice tone="error">{error}</Notice>;
  if (!data) {
    return (
      <div className="grid gap-3 md:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-32 bg-white/10" />
        ))}
      </div>
    );
  }

  const names = new Map(data.agents.map((agent) => [agent.key, agent.name]));
  const activity = data.activity.filter(
    (item) => (filter === "all" || item.agent === filter) && (showRoutine || !item.routine),
  );
  const hiddenRoutine = data.activity.filter((item) => item.routine && (filter === "all" || item.agent === filter)).length;

  return (
    <div className="space-y-4 md:space-y-6">
      <StalledNotice overview={data} onWoken={refresh} />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {data.agents.map((agent) => (
          <AgentCard key={agent.key} agent={agent} />
        ))}
      </div>

      <p className="text-xs text-gray-500">
        {account.vault_mode
          ? "Private Vault is on: the listing agent never lists anything, and audio and video are scored by a single AI provider."
          : account.auto_list_enabled
            ? `The listing agent lists files that score ${account.auto_list_threshold}+ with clean usage rights and a clean audit.`
            : "Auto-list is off, so the listing agent only acts when you list a file yourself."}{" "}
        <Link href="/agency/settings" className="text-red-300 hover:text-red-200">
          Change in Settings
        </Link>
      </p>

      <div className="grid gap-4 lg:grid-cols-[1fr_2fr] lg:gap-6">
        <Panel title="Working on now" description="Updates every few seconds while the agents are busy.">
          {data.running.length === 0 ? (
            <EmptyState title="Nothing running">
              {data.agents.some((agent) => agent.queued > 0)
                ? "Queued work starts within a minute."
                : "New imports start the agents automatically."}
            </EmptyState>
          ) : (
            <ul className="space-y-3">
              {data.running.map((job) => (
                <li key={job.id} className="flex items-start gap-3 text-sm">
                  <span className="mt-1.5 h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-400" aria-hidden />
                  <span className="min-w-0">
                    <span className="block truncate text-gray-200">
                      {RUNNING_VERBS[job.kind] ?? "Working on"} {job.subject ?? "a file"}
                    </span>
                    <span className="block text-[11px] text-gray-500">
                      {job.agent ? names.get(job.agent) : "Agent"} · started {relativeTime(job.started_at)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel
          title="Activity"
          description="What the agents did over the last 7 days."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs text-gray-400">
                <span className="sr-only">Agent</span>
                <select
                  aria-label="Agent"
                  value={filter}
                  onChange={(event) => setFilter(event.target.value as AgentKey | "all")}
                  className="rounded-full border border-white/10 bg-black/40 px-3 py-1 text-xs text-white focus:border-white/20 focus:outline-none"
                >
                  {AGENT_FILTERS.map((option) => (
                    <option key={option.key} value={option.key}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-2 text-xs text-gray-400">
                <input
                  type="checkbox"
                  checked={showRoutine}
                  onChange={(event) => setShowRoutine(event.target.checked)}
                  className="accent-red-500"
                />
                Show routine checks
              </label>
            </div>
          }
        >
          {activity.length === 0 ? (
            <EmptyState title="Nothing to show yet">
              {hiddenRoutine > 0
                ? `${hiddenRoutine} routine ${hiddenRoutine === 1 ? "check" : "checks"} found nothing wrong.`
                : "Import some files and their progress appears here."}
            </EmptyState>
          ) : (
            <ul className="divide-y divide-white/5">
              {activity.map((item) => (
                <li key={item.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2 text-sm">
                  <span className={`min-w-0 flex-1 ${TONE_STYLES[item.tone]}`}>
                    {item.tone === "error" && <span className="sr-only">Failed: </span>}
                    {item.library_asset_id ? (
                      <Link href={`/agency/library?asset=${item.library_asset_id}`} className="hover:underline">
                        {item.text}
                      </Link>
                    ) : (
                      item.text
                    )}
                  </span>
                  <span className="shrink-0 text-[11px] text-gray-500">
                    {item.agent ? names.get(item.agent) : "Agent"} · {relativeTime(item.finished_at)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {!showRoutine && hiddenRoutine > 0 && activity.length > 0 && (
            <p className="mt-3 text-[11px] text-gray-500">
              {hiddenRoutine} routine {hiddenRoutine === 1 ? "check" : "checks"} with nothing wrong are hidden.
            </p>
          )}
        </Panel>
      </div>
    </div>
  );
}
