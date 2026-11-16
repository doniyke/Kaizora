import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { runFeatureAssetAgent } from "@/lib/agents/featureAssetAgent";
import { runUnfeatureAssetAgent } from "@/lib/agents/unfeatureAssetAgent";
import { runPricingAgent } from "@/lib/agents/pricingAgent";
import { runMerchandisingBatchAgent } from "@/lib/agents/merchandisingBatchAgent";
import { runCatalogBatchAgent } from "@/lib/agents/catalogBatchAgent";
import { runSearchOptimizationBatchAgent } from "@/lib/agents/searchOptimizationBatchAgent";
import { runPostLaunchBatchAgent } from "@/lib/agents/postLaunchBatchAgent";
import { runBundlingBatchAgent } from "@/lib/agents/bundlingBatchAgent";
import { runDebundlingBatchAgent } from "@/lib/agents/debundlingBatchAgent";
import { autoOptimizeBundleAfterCreate } from "@/lib/ai/bundleSearchOptimizationAgent";
import { requireAgentRunner } from "@/lib/agentRunAuth";
import { requireRemixUser } from "@/lib/remix/auth";

const RUNNERS: Record<string, () => Promise<any>> = {
  feature: runFeatureAssetAgent,
  unfeature: runUnfeatureAssetAgent,
  pricing: runPricingAgent,
  merchandising: runMerchandisingBatchAgent,
  catalog: runCatalogBatchAgent,
  search_optimization: async () => {
    // Run BOTH asset search-opt AND bundle search-opt for the authenticated user
    return await runSearchOptimizationBatchAgent();
  },
  post_launch: runPostLaunchBatchAgent,
  bundling: runBundlingBatchAgent,
  debundling: runDebundlingBatchAgent,
};

export async function POST(req: NextRequest, ctx: { params: Promise<{ type: string }> }) {
  try {
    const { type } = await ctx.params;

    // Each runner works across every creator's assets, so only the superadmin (or the scheduled run) starts one.
    const denied = await requireAgentRunner(req);
    if (denied) return denied;
    const auth = await requireRemixUser(req);
    const userData = { user: auth.userId ? { id: auth.userId } : null };

    const runner = RUNNERS[type];
    if (!runner) return NextResponse.json({ error: `Unknown agent: ${type}` }, { status: 400 });

    const result = await runner();

    // For search_optimization, ALSO run bundle search-opt for this user's bundles
    if (type === "search_optimization") {
      const { data: bundles } = userData.user
        ? await supabaseAdmin
            .from("bundles")
            .select("id, name, description, bundle_type, asset_ids")
            .eq("creator_id", userData.user.id)
        : { data: [] };
      for (const b of bundles || []) {
        await autoOptimizeBundleAfterCreate({
          id: b.id,
          name: b.name,
          description: b.description,
          bundle_type: b.bundle_type,
          asset_ids: b.asset_ids || [],
        });
      }
    }

    return NextResponse.json({ success: true, agent: type, result });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
