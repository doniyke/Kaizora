// Paid steps started by the studio agent: by the creator's click on a card, or
// by the agent itself within the creator's spending limit. One path for both,
// so the price is always re-checked against the stored estimate (Option A) and
// the same services as the studio's own buttons run.

import { after } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { createJob } from "@/lib/remix/jobs";
import { ProjectError } from "@/lib/remix/projects";
import { runRemixWorker } from "@/lib/remix/worker";
import { checkConfirmation } from "@/lib/remix/agentApiRules";
import { agentCaptions, agentLipSync, agentNarration, agentSfx, agentStems, agentUpscale, agentVoiceClean } from "@/lib/remix/agentApi";
import type { PaidTool } from "@/lib/remix/studioAgentRules";

/** The paid tools, priced (no confirm) or run (confirm + the exact price). */
export const PRICERS: Record<PaidTool, (userId: string, input: Record<string, unknown>) => Promise<unknown>> = {
  upscale: agentUpscale,
  captions: agentCaptions,
  stems: agentStems,
  voice_clean: agentVoiceClean,
  sfx: agentSfx,
  narration: agentNarration,
  lip_sync: agentLipSync,
};

/** Starts the generation of a priced plan at exactly that price. One job per plan: never charged twice. */
export async function startPlannedJob(userId: string, projectId: string, planId: string, expectedCredits: number, parentVersionId: string | null) {
  const { data: plan, error } = await supabaseAdmin
    .from("remix_blueprints")
    .select("id, project_id, owner_id, estimated_credits")
    .eq("id", planId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!plan || plan.owner_id !== userId || plan.project_id !== projectId) throw new ProjectError(404, "Plan not found.");
  const check = checkConfirmation(plan.estimated_credits, expectedCredits);
  if (!check.ok) throw new ProjectError(409, "The price changed. Ask the agent to price it again.");
  const { job, created } = await createJob(userId, projectId, {
    blueprintId: plan.id,
    idempotencyKey: `agent-${plan.id.replace(/-/g, "")}`,
    parentVersionId: parentVersionId ?? undefined,
  });
  // Start right away instead of waiting for the next cron tick.
  if (created) {
    after(async () => {
      try {
        await runRemixWorker({ budgetMs: 55_000 });
      } catch (err) {
        console.error("[remix/agent] immediate worker run failed", err);
      }
    });
  }
  return { job, created };
}

/** Runs a paid tool at exactly the price it was given; its options are checked again by the tool. */
export function runPaidTool(userId: string, projectId: string, tool: PaidTool, args: Record<string, unknown>, expectedCredits: number) {
  return PRICERS[tool](userId, { ...args, project_id: projectId, confirm: true, expected_credits: expectedCredits });
}
