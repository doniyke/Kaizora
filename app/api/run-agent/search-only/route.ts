import { runSearchOptimizationBatchAgent } from "@/lib/agents/searchOptimizationBatchAgent";
import { requireAgentRunner } from "@/lib/agentRunAuth";

export async function POST(req: Request) {
  const denied = await requireAgentRunner(req);
  if (denied) return denied;
  try {
    const result = await runSearchOptimizationBatchAgent();
    return Response.json({ success: true, result });
  } catch (e: any) {
    return Response.json({ success: false, error: e.message }, { status: 500 });
  }
}

export async function GET(req: Request) {
  return POST(req);
}
