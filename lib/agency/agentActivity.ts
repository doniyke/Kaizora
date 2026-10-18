// The agents an agency sees in its Agents view, and how a finished job reads
// in their activity feed.
//
// Under the hood every agent is a kind of job in the library queue; this
// file gives each one a name and turns a job's result into a sentence.
//
// Pure — the node:test suite loads this file directly.

export type AgentKey = "import" | "analysis" | "audit" | "listing";

export interface AgentDefinition {
  key: AgentKey;
  name: string;
  description: string;
  kinds: string[];
}

export const AGENTS: AgentDefinition[] = [
  {
    key: "import",
    name: "Import agent",
    description: "Unpacks archives, copies files in from connected storage and skips duplicates.",
    kinds: ["connector_sync", "ingest_upload", "unpack_archive", "ingest_remote"],
  },
  {
    key: "analysis",
    name: "Decision Layer agent",
    description: "Tags every file, checks it for usage-rights risks and scores it out of 100.",
    kinds: ["analyze"],
  },
  {
    key: "audit",
    name: "Audit agent",
    description: "Re-checks the whole library around the clock and repairs what it safely can.",
    kinds: ["audit"],
  },
  {
    key: "listing",
    name: "Listing agent",
    description: "Lists files that pass your rules on the marketplace, with AI-written copy and pricing.",
    kinds: ["auto_list"],
  },
];

export function agentForKind(kind: string): AgentDefinition | null {
  return AGENTS.find((agent) => agent.kinds.includes(kind)) ?? null;
}

export interface KindCounts {
  running?: number;
  queued?: number;
  done_24h?: number;
  failed_24h?: number;
  last_finished_at?: string | null;
}

export type AgentStatus = "working" | "waiting" | "idle";

/** Sum one agent's job kinds into its status. */
export function summarizeAgent(agent: AgentDefinition, byKind: Record<string, KindCounts>) {
  let running = 0;
  let queued = 0;
  let done = 0;
  let failed = 0;
  let lastFinished: string | null = null;
  for (const kind of agent.kinds) {
    const counts = byKind[kind];
    if (!counts) continue;
    running += Number(counts.running ?? 0);
    queued += Number(counts.queued ?? 0);
    done += Number(counts.done_24h ?? 0);
    failed += Number(counts.failed_24h ?? 0);
    if (counts.last_finished_at && (!lastFinished || counts.last_finished_at > lastFinished)) {
      lastFinished = counts.last_finished_at;
    }
  }
  const status: AgentStatus = running > 0 ? "working" : queued > 0 ? "waiting" : "idle";
  return { status, running, queued, done_24h: done, failed_24h: failed, last_finished_at: lastFinished };
}

/**
 * The worker wakes every minute. If work is waiting and it hasn't woken for
 * a few minutes, nothing is going to happen until someone looks at the
 * scheduler.
 */
export const WORKER_STALE_MS = 3 * 60_000;

export function workerLooksStalled(
  lastRunAt: string | null,
  waitingJobs: number,
  now: number = Date.now(),
): boolean {
  if (waitingJobs === 0) return false;
  if (!lastRunAt) return true;
  return now - new Date(lastRunAt).getTime() > WORKER_STALE_MS;
}

export interface FinishedJob {
  kind: string;
  status: string;
  result: Record<string, unknown> | null;
  last_error: string | null;
  payload: Record<string, unknown>;
}

export type ActivityTone = "ok" | "warn" | "error";

function firstLine(text: string | null | undefined): string {
  return (text ?? "").split("\n")[0].slice(0, 160);
}

/** One line for the activity feed. `subject` is the file or import it was about. */
export function describeJob(job: FinishedJob, subject: string | null): { text: string; tone: ActivityTone } {
  const what = subject || String(job.payload.file_name ?? job.payload.archive_name ?? "a file");
  const result = job.result ?? {};

  if (job.status === "failed") {
    const agent = agentForKind(job.kind)?.name ?? "An agent";
    return { text: `${agent} couldn't process ${what}: ${firstLine(job.last_error) || "unknown error"}`, tone: "error" };
  }

  switch (job.kind) {
    case "ingest_upload":
    case "ingest_remote":
      if (result.archive) return { text: `Queued ${what} for unpacking`, tone: "ok" };
      if (result.outcome === "duplicate") return { text: `Skipped ${what}: already in the library`, tone: "ok" };
      return { text: `Imported ${what}`, tone: "ok" };
    case "unpack_archive": {
      const failed = Number(result.failed ?? 0);
      return {
        text: `Unpacked ${what}${failed > 0 ? `, ${failed} ${failed === 1 ? "file" : "files"} couldn't be read` : ""}`,
        tone: failed > 0 ? "warn" : "ok",
      };
    }
    case "connector_sync": {
      const listed = Number(result.listed ?? 0);
      return { text: `Found ${listed.toLocaleString("en-US")} ${listed === 1 ? "file" : "files"} to import`, tone: "ok" };
    }
    case "analyze": {
      if (result.skipped) return { text: `Skipped ${what}: ${String(result.skipped)}`, tone: "ok" };
      const flags = Array.isArray(result.rights_flags) ? result.rights_flags.length : 0;
      const score = result.score == null ? "not scored" : `scored ${result.score}/100`;
      const rights = flags > 0 ? `, ${flags} usage-rights ${flags === 1 ? "flag" : "flags"}` : "";
      return { text: `Analyzed ${what}: ${score}${rights}`, tone: flags > 0 ? "warn" : "ok" };
    }
    case "audit": {
      if (result.skipped) return { text: `Skipped ${what}: ${String(result.skipped)}`, tone: "ok" };
      const repaired = Array.isArray(result.repaired) ? result.repaired.length : 0;
      if (result.health === "flagged") return { text: `Flagged ${what} for a person to check`, tone: "warn" };
      if (repaired > 0) return { text: `Repaired ${what}`, tone: "ok" };
      return { text: `Checked ${what}: healthy`, tone: "ok" };
    }
    case "auto_list": {
      if (result.relisted) return { text: `Put ${what} back on the marketplace`, tone: "ok" };
      if (result.listed_asset_id) {
        const price = Number(result.price_cents);
        const priced = Number.isFinite(price) ? ` at $${(price / 100).toFixed(2)}` : "";
        return {
          text: result.published === false ? `Listed ${what}${priced}; held by moderation` : `Listed ${what}${priced}`,
          tone: result.published === false ? "warn" : "ok",
        };
      }
      return { text: `Didn't list ${what}: ${String(result.skipped ?? "not eligible")}`, tone: "ok" };
    }
    default:
      return { text: `Finished work on ${what}`, tone: "ok" };
  }
}
