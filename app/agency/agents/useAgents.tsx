"use client";

import { useEffect, useState } from "react";
import { agencyFetch, postJson } from "@/lib/agency/client";
import { Notice, relativeTime, secondaryButtonClass } from "../ui";

export type AgentKey = "import" | "analysis" | "audit" | "listing";

export interface AgentSummary {
  key: AgentKey;
  name: string;
  description: string;
  status: "working" | "waiting" | "idle";
  running: number;
  queued: number;
  done_24h: number;
  failed_24h: number;
  last_finished_at: string | null;
}

export interface AgentsOverview {
  worker: { last_run_at: string | null; stalled: boolean };
  agents: AgentSummary[];
  running: Array<{ id: number; agent: AgentKey | null; kind: string; subject: string | null; started_at: string | null }>;
  activity: Array<{
    id: number;
    agent: AgentKey | null;
    kind: string;
    text: string;
    tone: "ok" | "warn" | "error";
    routine: boolean;
    library_asset_id: string | null;
    finished_at: string | null;
  }>;
}

/** The agents' state, refreshed every few seconds while they're busy. */
export function useAgents() {
  const [data, setData] = useState<AgentsOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    agencyFetch<AgentsOverview>("/api/agency/agents")
      .then((next) => {
        if (cancelled) return;
        setData(next);
        setError(null);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [version]);

  const busy = Boolean(data?.agents.some((agent) => agent.status !== "idle"));
  useEffect(() => {
    const timer = setInterval(() => setVersion((v) => v + 1), busy ? 5_000 : 30_000);
    return () => clearInterval(timer);
  }, [busy]);

  return { data, error, refresh: () => setVersion((v) => v + 1) };
}

const STATUS_STYLES: Record<AgentSummary["status"], { label: string; dot: string; text: string }> = {
  working: { label: "Working", dot: "bg-emerald-400 animate-pulse", text: "text-emerald-200" },
  waiting: { label: "Queued", dot: "bg-amber-300", text: "text-amber-100" },
  idle: { label: "Idle", dot: "bg-gray-500", text: "text-gray-400" },
};

export function AgentStatus({ status }: { status: AgentSummary["status"] }) {
  const style = STATUS_STYLES[status];
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs ${style.text}`}>
      <span className={`h-2 w-2 rounded-full ${style.dot}`} aria-hidden />
      {style.label}
    </span>
  );
}

export function AgentCard({ agent, compact = false }: { agent: AgentSummary; compact?: boolean }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm text-white">{agent.name}</p>
        <AgentStatus status={agent.status} />
      </div>
      {!compact && <p className="mt-1 text-xs text-gray-500">{agent.description}</p>}
      <p className="mt-3 text-xs text-gray-300">
        {agent.running > 0 || agent.queued > 0
          ? `${agent.running.toLocaleString("en-US")} running · ${agent.queued.toLocaleString("en-US")} queued`
          : "Nothing waiting"}
      </p>
      <p className="mt-1 text-[11px] text-gray-500">
        {agent.done_24h.toLocaleString("en-US")} done in 24 h
        {agent.failed_24h > 0 && <span className="text-red-300"> · {agent.failed_24h.toLocaleString("en-US")} failed</span>}
        {agent.last_finished_at && ` · last ${relativeTime(agent.last_finished_at)}`}
      </p>
    </div>
  );
}

/**
 * Work is waiting but the agents haven't woken for a few minutes: the
 * scheduler that wakes them every minute has stopped. Starting them by hand
 * keeps things moving meanwhile.
 */
export function StalledNotice({ overview, onWoken }: { overview: AgentsOverview; onWoken: () => void }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  if (!overview.worker.stalled) return null;

  const wake = async () => {
    setState("busy");
    try {
      await postJson("/api/agency/agents/wake", {});
      setState("done");
      setTimeout(onWoken, 3_000);
    } catch {
      setState("error");
    }
  };

  return (
    <Notice tone="error">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span>
          Work is waiting, but the agents haven&apos;t started since{" "}
          {overview.worker.last_run_at ? relativeTime(overview.worker.last_run_at) : "they were set up"}. Start them now;
          if this keeps happening, tell KAIZORA support that the scheduler has stopped.
        </span>
        <button type="button" className={secondaryButtonClass} onClick={wake} disabled={state === "busy" || state === "done"}>
          {state === "busy" ? "Starting…" : state === "done" ? "Started" : state === "error" ? "Try again" : "Start agents now"}
        </button>
      </div>
    </Notice>
  );
}
