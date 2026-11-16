import { after } from "next/server";
import { runFeatureAssetAgent } from "@/lib/agents/featureAssetAgent";
import { runUnfeatureAssetAgent } from "@/lib/agents/unfeatureAssetAgent";
import { runPricingAgent } from "@/lib/agents/pricingAgent";
import { runMerchandisingBatchAgent } from "@/lib/agents/merchandisingBatchAgent";
import { runCatalogBatchAgent } from "@/lib/agents/catalogBatchAgent";
import { runSearchOptimizationBatchAgent } from "@/lib/agents/searchOptimizationBatchAgent";
import { runPostLaunchBatchAgent } from "@/lib/agents/postLaunchBatchAgent";
import { runBundlingBatchAgent } from "@/lib/agents/bundlingBatchAgent";
import { runDebundlingBatchAgent } from "@/lib/agents/debundlingBatchAgent";
import { requireAgentRunner } from "@/lib/agentRunAuth";

const CRON_ENABLED = true; 

const AGENTS: { name: string; run: () => Promise<any> }[] = [
  { name: "pricing", run: runPricingAgent },
  { name: "feature", run: runFeatureAssetAgent },
  { name: "unfeature", run: runUnfeatureAssetAgent },
  { name: "merchandising", run: runMerchandisingBatchAgent },
  { name: "catalog", run: runCatalogBatchAgent },
  { name: "search_optimization", run: runSearchOptimizationBatchAgent },
  { name: "post_launch", run: runPostLaunchBatchAgent },
  { name: "bundling", run: runBundlingBatchAgent },
  { name: "debundling", run: runDebundlingBatchAgent },
];

async function runAgentsBatch() {
  const results: Record<string, any> = {};
  const failures: string[] = [];

  for (let i = 0; i < AGENTS.length; i++) {
    const { name, run } = AGENTS[i];
    try {
      results[name] = (await run()) ?? "done";
    } catch (err: any) {
      results[name] = { error: err?.message || String(err) };
      failures.push(name);
    }
  }

  const summary = {
    success: failures.length === 0,
    succeeded: AGENTS.length - failures.length,
    failed: failures,
    results,
  };

  console.log("Cron agent batch completed", summary);
  return summary;
}

export async function POST(req: Request) {
  const denied = await requireAgentRunner(req);
  if (denied) return denied;
  if (!CRON_ENABLED) {
    return Response.json(
      {
        accepted: false,
        skipped: true,
        reason: "CRON_ENABLED is false; agent batch not queued",
      },
      { status: 503 },
    );
  }

  after(async () => {
    try {
      await runAgentsBatch();
    } catch (error) {
      console.error("Cron agent batch crashed", error);
    }
  });

  return Response.json(
    {
      accepted: true,
      queued: AGENTS.length,
      message: "Agent batch queued",
    },
    { status: 202 },
  );
}

export async function GET(req: Request) {
  return POST(req);
}
