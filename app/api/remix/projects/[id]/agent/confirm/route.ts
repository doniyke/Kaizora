import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireRemixUser } from "@/lib/remix/auth";
import { ProjectError, assertUuid, projectErrorResponse } from "@/lib/remix/projects";
import { PAID_TOOLS } from "@/lib/remix/studioAgentRules";
import { runPaidTool, startPlannedJob } from "@/lib/remix/agentActions";
import { rememberStart } from "@/lib/remix/agentMemory";
import { supabaseAdmin } from "@/lib/supabaseServer";

// Paid tools (upscale, captions…) run inside this request, as from their own tabs.
export const maxDuration = 300;

const body = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("generate"),
    plan_id: z.string().uuid(),
    expected_credits: z.number().int().min(0),
    parent_version_id: z.string().uuid().nullable().optional(),
  }).strict(),
  z.object({
    kind: z.literal("tool"),
    tool: z.enum(PAID_TOOLS),
    args: z.record(z.string(), z.unknown()),
    expected_credits: z.number().int().min(0),
  }).strict(),
]);

/**
 * POST — the creator pressed the button on one of the agent's cards (a price
 * above their auto-spend limit). The exact price shown must match the price
 * now (Option A); then the same services as the studio's own buttons run.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  try {
    const { id } = await params;
    const projectId = assertUuid(id, "project id");
    const parsed = body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) throw new ProjectError(400, "This card can't be confirmed. Ask the agent again.");
    const input = parsed.data;
    if (input.kind === "generate") {
      const { job, created } = await startPlannedJob(auth.userId, projectId, input.plan_id, input.expected_credits, input.parent_version_id ?? null);
      if (created) {
        const { data: bp } = await supabaseAdmin.from("remix_blueprints").select("blueprint").eq("id", input.plan_id).maybeSingle();
        const plan = (bp?.blueprint ?? {}) as { instruction?: string; output?: unknown; preserve?: Record<string, unknown>; modify?: unknown };
        await rememberStart({ ownerId: auth.userId, projectId, jobId: (job as { id: string }).id, request: plan.instruction ?? "", settings: { output: plan.output, keep: Object.keys(plan.preserve ?? {}), change: plan.modify } });
      }
      return NextResponse.json({ success: true, job, created }, { status: created ? 202 : 200 });
    }
    const result = await runPaidTool(auth.userId, projectId, input.tool, input.args, input.expected_credits);
    return NextResponse.json({ success: true, result });
  } catch (error) {
    const { body: errBody, status } = projectErrorResponse(error);
    return NextResponse.json(errBody, { status });
  }
}
