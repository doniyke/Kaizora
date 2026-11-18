import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { CAMPAIGN_STATUS } from "@/lib/campaigns/catalog";
import { listOwnedCampaigns } from "@/lib/campaigns/data";
import { errorResponse, readBody, requireUser } from "@/lib/campaigns/http";
import { createCampaign } from "@/lib/campaigns/manage";
import { productionOf } from "@/lib/campaigns/remixRules";

/** GET /api/campaigns — the signed-in brand's campaigns. */
export async function GET(req: Request) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  try {
    const campaigns = await listOwnedCampaigns(caller.userId);
    const ids = campaigns.map((campaign) => campaign.id);
    const [{ data: brands }, { data: deliverables }] = await Promise.all([
      supabaseAdmin.from("campaign_brands").select("id, name").eq("owner_id", caller.userId),
      ids.length
        ? supabaseAdmin.from("campaign_deliverables").select("campaign_id, status").in("campaign_id", ids)
        : Promise.resolve({ data: [] as Array<{ campaign_id: string; status: string }> }),
    ]);
    const brandName = new Map((brands ?? []).map((brand) => [brand.id as string, brand.name as string]));
    const progress = new Map<string, { total: number; approved: number; review: number }>();
    for (const row of deliverables ?? []) {
      const entry = progress.get(row.campaign_id) ?? { total: 0, approved: 0, review: 0 };
      entry.total += 1;
      if (row.status === "approved") entry.approved += 1;
      if (row.status === "in_review") entry.review += 1;
      progress.set(row.campaign_id, entry);
    }
    return NextResponse.json({
      campaigns: campaigns.map((campaign) => ({
        id: campaign.id,
        name: campaign.name,
        brand: campaign.brand_id ? brandName.get(campaign.brand_id) ?? null : null,
        status: campaign.status,
        status_label: CAMPAIGN_STATUS[campaign.status].label,
        stage: CAMPAIGN_STATUS[campaign.status].stage,
        autopilot: campaign.autopilot,
        production: productionOf(campaign),
        budget_cents: campaign.budget_cents,
        due_date: campaign.due_date,
        platforms: campaign.platforms,
        deliverables: progress.get(campaign.id) ?? { total: 0, approved: 0, review: 0 },
        created_at: campaign.created_at,
      })),
    });
  } catch (error) {
    return errorResponse(error, "list campaigns");
  }
}

/** POST /api/campaigns — create a campaign; the brief agent starts at once. */
export async function POST(req: Request) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  try {
    const campaign = await createCampaign(caller.userId, await readBody(req));
    return NextResponse.json({ id: campaign.id }, { status: 201 });
  } catch (error) {
    return errorResponse(error, "create campaign");
  }
}
