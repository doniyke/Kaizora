import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { CAMPAIGN_STATUS } from "@/lib/campaigns/catalog";
import { listOwnedCampaigns, peopleById } from "@/lib/campaigns/data";
import { isHistory, madeBy, sumResults, type PostNumbers } from "@/lib/campaigns/historyRules";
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
    // History (Charles 2026-12-04): who made each finished one, what it cost, what its posts did.
    const pastIds = campaigns.filter((campaign) => isHistory(campaign.status)).map((campaign) => campaign.id);
    const [{ data: brands }, { data: deliverables }, { data: payments }, { data: posts }, people] = await Promise.all([
      supabaseAdmin.from("campaign_brands").select("id, name").eq("owner_id", caller.userId),
      ids.length
        ? supabaseAdmin.from("campaign_deliverables").select("campaign_id, status").in("campaign_id", ids)
        : Promise.resolve({ data: [] as Array<{ campaign_id: string; status: string }> }),
      pastIds.length
        ? supabaseAdmin.from("campaign_payments").select("campaign_id, total_cents").in("campaign_id", pastIds).eq("status", "paid")
        : Promise.resolve({ data: [] as Array<{ campaign_id: string; total_cents: number }> }),
      pastIds.length
        ? supabaseAdmin.from("campaign_posts").select("campaign_id, status, metrics").in("campaign_id", pastIds)
        : Promise.resolve({ data: [] as Array<{ campaign_id: string; status: string; metrics: Partial<PostNumbers> | null }> }),
      peopleById(campaigns.flatMap((campaign) => [campaign.creator_id, campaign.maker_id])),
    ]);
    const paid = new Map(((payments ?? []) as Array<{ campaign_id: string; total_cents: number }>).map((row) => [row.campaign_id, row.total_cents]));
    const postsBy = new Map<string, Array<{ status: string; metrics: Partial<PostNumbers> | null }>>();
    for (const row of (posts ?? []) as Array<{ campaign_id: string; status: string; metrics: Partial<PostNumbers> | null }>) {
      postsBy.set(row.campaign_id, [...(postsBy.get(row.campaign_id) ?? []), row]);
    }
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
        made_by: madeBy(
          productionOf(campaign),
          campaign.creator_id ? people.get(campaign.creator_id)?.display_name ?? null : null,
          campaign.maker_id ? people.get(campaign.maker_id)?.display_name ?? null : null,
        ),
        delivered_at: campaign.delivered_at,
        completed_at: campaign.completed_at,
        cancelled_at: campaign.cancelled_at,
        paid_cents: isHistory(campaign.status) ? paid.get(campaign.id) ?? (productionOf(campaign) === "creator" ? null : 0) : null,
        results: isHistory(campaign.status) ? sumResults(postsBy.get(campaign.id) ?? []) : null,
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
