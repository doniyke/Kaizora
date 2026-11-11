// The agent's track record for one creator (Charles 2026-11-09: "the agent needs
// to be showcased ... an agent powered studio"). Only real numbers from their
// own work: nothing is estimated or rounded up. Pure (no server imports).

import { overallFidelity } from "./checkRules.ts";

export type AgentStats = {
  /** Versions the agent made for this creator. */
  made: number;
  /** Average match to their elements & characters (0–100), over checked versions; null when none were checked. */
  averageMatch: number | null;
  /** Weak results the agent redid on its own (automatic retries). */
  autoFixes: number;
  /** Median minutes from request to finished result; null when no job finished. */
  medianMinutes: number | null;
};

type VersionRow = { validation: unknown };
type JobRow = { status: string; auto_retries_used: number | null; created_at: string; finished_at: string | null };

export function computeAgentStats(versions: VersionRow[], jobs: JobRow[]): AgentStats {
  const scores = versions
    .map((v) => overallFidelity(v.validation as Record<string, { score?: number; verdict?: string }> | null))
    .filter((s): s is number => typeof s === "number");
  const done = jobs.filter((j) => j.status === "done");
  const minutes = done
    .filter((j) => j.finished_at)
    .map((j) => (Date.parse(j.finished_at!) - Date.parse(j.created_at)) / 60000)
    .filter((m) => Number.isFinite(m) && m > 0)
    .sort((a, b) => a - b);
  const mid = minutes.length ? (minutes.length % 2 ? minutes[(minutes.length - 1) / 2] : (minutes[minutes.length / 2 - 1] + minutes[minutes.length / 2]) / 2) : null;
  return {
    made: versions.length,
    averageMatch: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
    autoFixes: done.reduce((n, j) => n + (j.auto_retries_used ?? 0), 0),
    medianMinutes: mid === null ? null : Math.max(1, Math.round(mid)),
  };
}
