import { creatorReceives } from "@/lib/campaigns/pricing";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { getRoyaltyPercent } from "@/app/api/admin/royalty/route";

export async function GET(req: Request) {
  try {
    const authHeader = req.headers.get("authorization");
    const token = authHeader?.replace("Bearer ", "");

    if (!token) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data, error } = await supabaseAdmin.auth.getUser(token);
    const user = data?.user;

    if (error || !user) {
      return NextResponse.json({ error: "Invalid user" }, { status: 401 });
    }

    // Use the same source as the creator dashboard so seller earnings always
    // reflect net seller revenue after marketplace commission.
    const { data: sales, error: salesError } = await supabaseAdmin
      .from("transactions")
      .select(
        `
        id,
        amount_cents,
        platform_fee_cents,
        created_at,
        status,
        creator_id,
        buyer_id,
        asset_id,
        currency
      `
      )
      .eq("creator_id", user.id)
      .order("created_at", { ascending: false });

    if (salesError) {
      console.error("Sales fetch error:", salesError);
      return NextResponse.json(
        { error: "Failed to fetch sales" },
        { status: 500 }
      );
    }

    const saleIds = (sales || []).map((sale) => sale.id);
    const { data: payoutRows, error: payoutError } = saleIds.length
      ? await supabaseAdmin
          .from("seller_payouts")
          .select(
            "transaction_id, status, seller_payout_cents, stripe_transfer_id, failure_reason, paid_at",
          )
          .in("transaction_id", saleIds)
      : { data: [], error: null };

    if (payoutError) {
      console.error("Seller payouts fetch error:", payoutError);
    }

    const payoutByTransactionId = new Map(
      (payoutRows || []).map((row) => [row.transaction_id, row]),
    );

    // Fetch all related data
    const transactions = await Promise.all(
      (sales || []).map(async (sale) => {
        // Get buyer email from auth.users (correct location)
        const { data: authUser } = await supabaseAdmin.auth.admin.getUserById(
          sale.buyer_id
        );
        const buyerEmail = authUser?.user?.email || "Unknown";

        // Get buyer display name from profiles
        const { data: profile } = await supabaseAdmin
          .from("profiles")
          .select("display_name")
          .eq("id", sale.buyer_id)
          .single();

        // Get asset info
        const { data: asset } = await supabaseAdmin
          .from("assets")
          .select("title")
          .eq("id", sale.asset_id)
          .single();

        const payout = payoutByTransactionId.get(sale.id);
        const payoutStatus = payout?.status || "pending";
        const sellerPayoutCents =
          payout?.seller_payout_cents ??
          ((sale.amount_cents || 0) - (sale.platform_fee_cents || 0));

        return {
          id: sale.id,
          purchased_at: sale.created_at,
          asset_title: asset?.title || "Unknown Asset",
          buyer_email: buyerEmail,
          buyer_name: profile?.display_name || buyerEmail.split("@")[0],
          purchase_price: sale.amount_cents || 0,
          platform_fee_cents: sale.platform_fee_cents || 0,
          net_earnings_cents: sellerPayoutCents,
          status: payoutStatus,
          payout_status: payoutStatus,
          payout_received_at: payout?.paid_at || null,
          payout_failure_reason: payout?.failure_reason || null,
          stripe_transfer_id: payout?.stripe_transfer_id || null,
          currency: sale.currency || "usd",
        };
      })
    );

    // ── Campaign work ───────────────────────────────────────────────────────
    // A hired campaign pays the creator's agreed price in full on the brand's
    // final approval (KAIZORA's fee is on top, paid by the brand).
    const campaignSales = await campaignEarnings(user.id);
    transactions.push(...campaignSales);
    transactions.sort((a, b) => Date.parse(b.purchased_at) - Date.parse(a.purchased_at));

    const paidSales = transactions.filter((sale) => sale.payout_status === "paid");
    const totalEarnings =
      paidSales.reduce((sum, sale) => sum + (sale.net_earnings_cents || 0), 0) ||
      0;
    const totalSales = paidSales.length || 0;

    const now = new Date();
    const firstDayOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const thisMonth =
      paidSales
        .filter((sale) => new Date(sale.purchased_at) >= firstDayOfMonth)
        .reduce((sum, sale) => sum + (sale.net_earnings_cents || 0), 0) || 0;

    // ── Royalty income ──────────────────────────────────────────────────────
    // The 3% this user earns as the ORIGINAL creator when a downstream resale
    // of their Commercial-locked asset sells.
    const { data: royaltyRows } = await supabaseAdmin
      .from("royalty_payouts")
      .select("*")
      .eq("original_creator_id", user.id);

    const royalties = await Promise.all(
      (royaltyRows || []).map(async (r) => {
        const { data: asset } = await supabaseAdmin
          .from("assets")
          .select("title")
          .eq("id", r.asset_id)
          .single();
        const { data: sellerProfile } = await supabaseAdmin
          .from("profiles")
          .select("display_name")
          .eq("id", r.seller_id)
          .single();
        return {
          id: r.id,
          created_at: r.created_at || null,
          asset_title: asset?.title || "Unknown Asset",
          seller_name: sellerProfile?.display_name || "A reseller",
          sale_price_cents: r.sale_price_cents || 0,
          royalty_cents: r.royalty_cents || 0,
          status: r.status || "pending",
        };
      })
    );

    royalties.sort(
      (a, b) =>
        new Date(b.created_at || 0).getTime() -
        new Date(a.created_at || 0).getTime()
    );

    const totalRoyalties = royalties.reduce(
      (sum, r) => sum + r.royalty_cents,
      0
    );
    const royaltyThisMonth = royalties
      .filter((r) => r.created_at && new Date(r.created_at) >= firstDayOfMonth)
      .reduce((sum, r) => sum + r.royalty_cents, 0);
    const royaltyPending = royalties
      .filter((r) => r.status !== "paid")
      .reduce((sum, r) => sum + r.royalty_cents, 0);

    const royaltyPercent = await getRoyaltyPercent();

    return NextResponse.json({
      stats: {
        totalEarnings,
        totalSales,
        thisMonth,
        totalRoyalties,
        royaltyThisMonth,
        royaltyPending,
      },
      transactions,
      royalties,
      royaltyPercent,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown error";
    console.error("Earnings API error:", err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

const CAMPAIGN_PAYOUT_STATUS: Record<string, string> = {
  paid: "paid",
  failed: "failed",
  refunded: "refunded",
  held: "pending",
  releasing: "pending",
  waiting_for_account: "pending",
};

/** Campaign payments to this creator, shaped like marketplace sales for the Earnings page. */
async function campaignEarnings(creatorId: string) {
  const { data: payments } = await supabaseAdmin
    .from("campaign_payments")
    .select("id, campaign_id, price_cents, fee_cents, total_cents, currency, status, payout_status, payout_error, stripe_transfer_id, paid_at, released_at, created_at")
    .eq("creator_id", creatorId)
    .in("status", ["paid", "refunded"]);
  if (!payments?.length) return [];

  const { data: campaigns } = await supabaseAdmin
    .from("campaigns")
    .select("id, name, brand_id")
    .in("id", payments.map((payment) => payment.campaign_id));
  const brandIds = (campaigns ?? []).map((campaign) => campaign.brand_id).filter(Boolean);
  const { data: brands } = brandIds.length
    ? await supabaseAdmin.from("campaign_brands").select("id, name").in("id", brandIds)
    : { data: [] as Array<{ id: string; name: string }> };
  const campaignById = new Map((campaigns ?? []).map((campaign) => [campaign.id, campaign]));
  const brandById = new Map((brands ?? []).map((brand) => [brand.id, brand.name as string]));

  return payments.map((payment) => {
    const campaign = campaignById.get(payment.campaign_id);
    const brandName = (campaign?.brand_id && brandById.get(campaign.brand_id)) || "Brand campaign";
    const net = creatorReceives(payment);
    const status = payment.status === "refunded" ? "refunded" : CAMPAIGN_PAYOUT_STATUS[payment.payout_status] ?? "pending";
    return {
      id: `campaign-${payment.id}`,
      purchased_at: payment.paid_at || payment.created_at,
      asset_title: `Campaign · ${campaign?.name ?? "Campaign"}`,
      buyer_email: "",
      buyer_name: brandName,
      purchase_price: payment.price_cents,
      platform_fee_cents: payment.price_cents - net,
      net_earnings_cents: net,
      status,
      payout_status: status,
      payout_received_at: payment.released_at,
      payout_failure_reason: payment.payout_status === "waiting_for_account" ? "Set up payouts to receive this." : payment.payout_error,
      stripe_transfer_id: payment.stripe_transfer_id,
      currency: payment.currency || "usd",
    };
  });
}
