// The Agents view: what each agent is doing for one agency right now, and
// what it did lately — read straight from the job queue.

import { supabaseAdmin } from "@/lib/supabaseServer";
import {
  agentForKind,
  AGENTS,
  describeJob,
  summarizeAgent,
  workerLooksStalled,
  type KindCounts,
} from "@/lib/agency/agentActivity";
import { LIBRARY_JOB_KINDS } from "@/lib/agency/jobs";

const FEED_LIMIT = 60;
const RUNNING_LIMIT = 12;

interface JobRow {
  id: number;
  kind: string;
  status: string;
  payload: Record<string, unknown>;
  result: Record<string, unknown> | null;
  last_error: string | null;
  library_asset_id: string | null;
  import_id: string | null;
  locked_at: string | null;
  finished_at: string | null;
}

const JOB_COLUMNS = "id, kind, status, payload, result, last_error, library_asset_id, import_id, locked_at, finished_at";

/** A readable name for what a job was about: the file, or the import. */
async function subjectsFor(jobs: JobRow[]): Promise<(job: JobRow) => string | null> {
  const assetIds = Array.from(new Set(jobs.map((job) => job.library_asset_id).filter((id): id is string => Boolean(id))));
  const importIds = Array.from(new Set(jobs.map((job) => job.import_id).filter((id): id is string => Boolean(id))));

  const [assets, imports] = await Promise.all([
    assetIds.length
      ? supabaseAdmin.from("library_assets").select("id, title, file_name").in("id", assetIds).then(({ data }) => data ?? [])
      : [],
    importIds.length
      ? supabaseAdmin.from("library_imports").select("id, label, source").in("id", importIds).then(({ data }) => data ?? [])
      : [],
  ]);
  const assetNames = new Map(assets.map((row) => [row.id, row.title || row.file_name]));
  const importNames = new Map(imports.map((row) => [row.id, row.label || null]));

  return (job) => {
    if (job.library_asset_id && assetNames.has(job.library_asset_id)) return assetNames.get(job.library_asset_id) ?? null;
    const file = job.payload.file as { name?: string } | undefined;
    const named = job.payload.file_name ?? job.payload.archive_name ?? file?.name;
    if (named) return String(named);
    if (job.import_id) {
      const label = importNames.get(job.import_id);
      return label ? `the “${label}” import` : "an import";
    }
    return null;
  };
}

export async function agentsOverview(ownerId: string) {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const [{ data: heartbeat }, { data: stats }, { data: running }, { data: finished }] = await Promise.all([
    supabaseAdmin.from("library_worker_heartbeat").select("last_run_at").eq("id", 1).maybeSingle(),
    supabaseAdmin.rpc("agency_agent_stats", { p_owner: ownerId }),
    supabaseAdmin
      .from("library_jobs")
      .select(JOB_COLUMNS)
      .eq("owner_id", ownerId)
      .in("kind", [...LIBRARY_JOB_KINDS])
      .eq("status", "running")
      .order("locked_at", { ascending: true })
      .limit(RUNNING_LIMIT),
    supabaseAdmin
      .from("library_jobs")
      .select(JOB_COLUMNS)
      .eq("owner_id", ownerId)
      .in("kind", [...LIBRARY_JOB_KINDS])
      .in("status", ["done", "failed"])
      .gte("finished_at", since)
      .order("finished_at", { ascending: false })
      .limit(FEED_LIMIT),
  ]);

  const byKind = (stats ?? {}) as Record<string, KindCounts>;
  const agents = AGENTS.map((agent) => ({
    key: agent.key,
    name: agent.name,
    description: agent.description,
    ...summarizeAgent(agent, byKind),
  }));
  const waiting = agents.reduce((sum, agent) => sum + agent.queued, 0);
  const lastRunAt = (heartbeat?.last_run_at as string | null | undefined) ?? null;

  const runningJobs = (running ?? []) as JobRow[];
  const finishedJobs = (finished ?? []) as JobRow[];
  const subjectOf = await subjectsFor([...runningJobs, ...finishedJobs]);

  return {
    worker: {
      last_run_at: lastRunAt,
      stalled: workerLooksStalled(lastRunAt, waiting),
    },
    agents,
    running: runningJobs.map((job) => ({
      id: job.id,
      agent: agentForKind(job.kind)?.key ?? null,
      kind: job.kind,
      subject: subjectOf(job),
      started_at: job.locked_at,
    })),
    activity: finishedJobs.map((job) => {
      const line = describeJob(job, subjectOf(job));
      return {
        id: job.id,
        agent: agentForKind(job.kind)?.key ?? null,
        kind: job.kind,
        text: line.text,
        tone: line.tone,
        // A clean audit is routine; the feed can hide those.
        routine: job.kind === "audit" && job.status === "done" && line.tone === "ok" && !/^Repaired/.test(line.text),
        library_asset_id: job.library_asset_id,
        finished_at: job.finished_at,
      };
    }),
  };
}
