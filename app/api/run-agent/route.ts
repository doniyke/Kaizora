import { runFeatureAssetAgent } from "@/lib/agents/featureAssetAgent";
import { runUnfeatureAssetAgent } from "@/lib/agents/unfeatureAssetAgent";
import { runPricingAgent } from "@/lib/agents/pricingAgent";
import { runMerchandisingBatchAgent } from "@/lib/agents/merchandisingBatchAgent";
import { runCatalogBatchAgent } from "@/lib/agents/catalogBatchAgent";
import { requireAgentRunner } from "@/lib/agentRunAuth";

export async function GET(req: Request) {
  const denied = await requireAgentRunner(req);
  if (denied) return denied;
  await runFeatureAssetAgent();
  await runUnfeatureAssetAgent();
  await runPricingAgent();
  await runMerchandisingBatchAgent();
  await runCatalogBatchAgent();

  return new Response("All agents ran");
}
