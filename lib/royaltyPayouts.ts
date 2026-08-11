import Stripe from "stripe";
import { supabaseAdmin } from "@/lib/supabaseServer";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: "2025-12-15.clover" as any,
});

export async function retryPendingRoyaltyPayouts(options?: {
  originalCreatorId?: string | null;
  payoutId?: string | null;
  limit?: number;
}) {
  const limit = Math.min(Math.max(options?.limit || 50, 1), 200);

  let query = supabaseAdmin
    .from("royalty_payouts")
    .select(
      "id, original_creator_id, seller_id, asset_id, sale_price_cents, royalty_cents, status",
    )
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(limit);

  if (options?.originalCreatorId) {
    query = query.eq("original_creator_id", options.originalCreatorId);
  }

  if (options?.payoutId) {
    query = query.eq("id", options.payoutId);
  }

  const { data: pendingRows, error } = await query;
  if (error) {
    throw new Error(error.message);
  }

  if (!pendingRows || pendingRows.length === 0) {
    return {
      success: true,
      attempted: 0,
      paid: 0,
      remainingPending: 0,
      results: [] as Array<Record<string, unknown>>,
    };
  }

  const creatorIds = [...new Set(pendingRows.map((row) => row.original_creator_id))];
  const { data: creatorProfiles, error: profileError } = await supabaseAdmin
    .from("profiles")
    .select("id, stripe_account_id, stripe_onboarding_status")
    .in("id", creatorIds);

  if (profileError) {
    throw new Error(profileError.message);
  }

  const profileByCreatorId = new Map(
    (creatorProfiles || []).map((profile) => [profile.id, profile]),
  );

  let paid = 0;
  const results: Array<Record<string, unknown>> = [];

  for (const row of pendingRows) {
    const creatorProfile = profileByCreatorId.get(row.original_creator_id);
    if (
      !creatorProfile?.stripe_account_id ||
      creatorProfile.stripe_onboarding_status !== "completed"
    ) {
      results.push({
        payout_id: row.id,
        status: "skipped",
        reason: "Creator Stripe onboarding incomplete",
      });
      continue;
    }

    try {
      const royaltyTransfer = await stripe.transfers.create({
        amount: row.royalty_cents,
        currency: "usd",
        destination: creatorProfile.stripe_account_id,
        description: `Creator royalty for asset ${row.asset_id}`,
      });

      const { error: updateError } = await supabaseAdmin
        .from("royalty_payouts")
        .update({
          stripe_transfer_id: royaltyTransfer.id,
          status: "paid",
        })
        .eq("id", row.id)
        .eq("status", "pending");

      if (updateError) {
        throw new Error(updateError.message);
      }

      paid += 1;
      results.push({
        payout_id: row.id,
        status: "paid",
        stripe_transfer_id: royaltyTransfer.id,
      });
    } catch (retryError: any) {
      results.push({
        payout_id: row.id,
        status: "failed",
        reason: retryError?.message || "Retry failed",
      });
    }
  }

  const stillPending = results.filter(
    (result) => result.status === "skipped" || result.status === "failed",
  ).length;

  return {
    success: true,
    attempted: pendingRows.length,
    paid,
    remainingPending: stillPending,
    results,
  };
}
