// The Kaizora Agent's memory (table remix_agent_memory): every piece of work it
// starts, and how it came out. Before planning, the agent reads its recent rows
// for the creator ("what worked before"). Every call is best-effort: memory
// never blocks or fails a job.

import { supabaseAdmin } from "@/lib/supabaseServer";
import { MEMORY_ROWS, formatMemory, memoryOfPlan, type MemoryRow } from "@/lib/remix/agentMemoryRules";
import { learnFromKept, styleForAgent } from "@/lib/remix/creatorStyle";

const TABLE = "remix_agent_memory";

/** A job the agent started (itself or from a card). */
export async function rememberStart(row: { ownerId: string; projectId: string; jobId: string; request: string; settings: unknown }) {
  try {
    await supabaseAdmin.from(TABLE).insert({
      owner_id: row.ownerId,
      project_id: row.projectId,
      job_id: row.jobId,
      request: row.request.slice(0, 2000),
      settings: row.settings ?? {},
    });
  } catch {
    // Memory is optional.
  }
}

/**
 * A job started from a stored plan (the agent itself, a card, or the studio's own
 * Generate button): its brief and settings are remembered, so the agent learns
 * from all of the creator's work.
 */
export async function rememberPlan(row: { ownerId: string; projectId: string; jobId: string; planId: string }) {
  try {
    const { data } = await supabaseAdmin.from("remix_blueprints").select("blueprint").eq("id", row.planId).maybeSingle();
    await rememberStart({ ownerId: row.ownerId, projectId: row.projectId, jobId: row.jobId, ...memoryOfPlan(data?.blueprint as never) });
  } catch {
    // Memory is optional.
  }
}

/** How an agent job came out (only rows the agent started exist, so other jobs change nothing). */
export async function rememberOutcome(jobId: string, outcome: { status: "done" | "weak" | "failed"; fidelity: number | null; versionId: string | null; model?: string | null; note?: string | null }) {
  try {
    await supabaseAdmin
      .from(TABLE)
      .update({
        outcome: outcome.status,
        fidelity: outcome.fidelity,
        version_id: outcome.versionId,
        model: outcome.model ?? null,
        note: outcome.note?.slice(0, 300) ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq("job_id", jobId);
  } catch {
    // Memory is optional.
  }
}

/** The creator kept (saved) a result the agent made. */
export async function rememberKept(versionId: string) {
  try {
    await supabaseAdmin.from(TABLE).update({ kept: true, updated_at: new Date().toISOString() }).eq("version_id", versionId);
  } catch {
    // Memory is optional.
  }
  // A kept result also teaches the agent the creator's taste (in the background).
  void learnFromKept(versionId);
}

/** The creator's recent agent work, as short lines for the agent ("" when there is none). */
export async function recentMemory(ownerId: string, limit = MEMORY_ROWS): Promise<string> {
  try {
    // Past work, and what the agent has learned about the creator's style and corrections.
    const [{ data }, style] = await Promise.all([
      supabaseAdmin
        .from(TABLE)
        .select("request, settings, outcome, fidelity, model, kept, created_at, note")
        .eq("owner_id", ownerId)
        .order("created_at", { ascending: false })
        .limit(limit),
      styleForAgent(ownerId),
    ]);
    return [formatMemory((data ?? []) as MemoryRow[]), style].filter(Boolean).join("\n\n");
  } catch {
    return "";
  }
}
