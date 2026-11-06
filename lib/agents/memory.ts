// What agents did and how it turned out: the table they read before acting
// again.
//
// One row per action. The agent records what it did; when a person reacts,
// the row is settled with an outcome and a plain-language lesson. Before its
// next job for the same account and the same brand, the agent reads its
// latest lessons. Lessons never cross brands, so an agency's clients stay
// apart.
//
// Never throws: a lost memory must not undo the step it describes, and agents
// run as they did before until the migration is applied.

import { supabaseAdmin } from "@/lib/supabaseServer";
import type { GuidedAgent } from "@/lib/agents/guidelines";

export type AgentOutcome = "approved" | "edited" | "rejected";

export interface MemoryScope {
  ownerId: string;
  /** Null for work that isn't for a named brand or client. */
  brandId: string | null;
}

export async function rememberAction(
  agent: GuidedAgent,
  scope: MemoryScope,
  entry: { campaignId: string; model: string | null; action: Record<string, unknown> },
): Promise<void> {
  const { error } = await supabaseAdmin.from("agent_memory").insert({
    agent,
    owner_id: scope.ownerId,
    brand_id: scope.brandId,
    campaign_id: entry.campaignId,
    model: entry.model,
    action: entry.action,
  });
  if (error) console.error("[agents/memory] could not remember", agent, error.message);
}

/** The agent's latest action on a campaign that nobody has reacted to yet. */
export async function pendingAction(
  agent: GuidedAgent,
  campaignId: string,
): Promise<{ id: string; action: Record<string, unknown> } | null> {
  const { data, error } = await supabaseAdmin
    .from("agent_memory")
    .select("id, action")
    .eq("agent", agent)
    .eq("campaign_id", campaignId)
    .is("outcome", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error("[agents/memory] could not load the pending action", agent, error.message);
    return null;
  }
  return data;
}

export async function settleAction(id: string, outcome: AgentOutcome, lesson: string): Promise<void> {
  const { error } = await supabaseAdmin
    .from("agent_memory")
    .update({ outcome, lesson, settled_at: new Date().toISOString() })
    .eq("id", id)
    .is("outcome", null);
  if (error) console.error("[agents/memory] could not settle", id, error.message);
}

/** Lessons for this account and brand, newest first. */
export async function recentLessons(agent: GuidedAgent, scope: MemoryScope, limit: number): Promise<string[]> {
  const query = supabaseAdmin
    .from("agent_memory")
    .select("lesson")
    .eq("agent", agent)
    .eq("owner_id", scope.ownerId)
    .not("lesson", "is", null);
  const { data, error } = await (scope.brandId ? query.eq("brand_id", scope.brandId) : query.is("brand_id", null))
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) {
    console.error("[agents/memory] could not read lessons", agent, error.message);
    return [];
  }
  return (data ?? []).map((row) => row.lesson as string);
}
