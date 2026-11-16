import { NextRequest, NextResponse } from "next/server";
import { runPostLaunchOptimizer } from "@/lib/agents/postLaunchOptimizer";
import { requireAgentRunner } from "@/lib/agentRunAuth";

export async function POST(req: NextRequest) {
  const denied = await requireAgentRunner(req);
  if (denied) return denied;
  try {
    await runPostLaunchOptimizer();
    return NextResponse.json({ success: true, message: "Post-launch optimization cycle complete" });
  } catch (error: any) {
    console.error("Optimize-all error:", error);
    return NextResponse.json({ error: "Failed", details: error.message }, { status: 500 });
  }
}
