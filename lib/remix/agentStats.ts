import { supabaseAdmin } from "@/lib/supabaseServer";
import { computeAgentStats, type AgentStats } from "@/lib/remix/agentStatsRules";

/** The agent's real track record for this creator (their own versions and jobs only). */
export async function getAgentStats(userId: string): Promise<AgentStats> {
  const [versions, jobs] = await Promise.all([
    supabaseAdmin.from("remix_versions").select("validation").eq("owner_id", userId).not("output_path", "is", null).limit(1000),
    supabaseAdmin.from("remix_jobs").select("status, auto_retries_used, created_at, finished_at").eq("owner_id", userId).limit(1000),
  ]);
  if (versions.error) throw new Error(versions.error.message);
  if (jobs.error) throw new Error(jobs.error.message);
  return computeAgentStats(versions.data ?? [], jobs.data ?? []);
}
