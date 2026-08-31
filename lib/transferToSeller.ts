import Stripe from "stripe";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { getPlatformFeePercent } from "@/app/api/admin/platform-fee/route";
import { getRoyaltyPercent } from "@/app/api/admin/royalty/route";
import { createNotification } from "@/lib/notifications";
import { sendSellerPayoutEmail } from "@/lib/email";
import {
  assetHasUpstreamCommercialObligation,
  getUpstreamRoyaltyRecipientId,
  type AssetLineageRecord,
} from "@/lib/licenseEnforcement";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: "2025-12-15.clover" as any,
});

export interface TransferParams {
  seller_id: string;
  amount_cents: number;
  asset_id?: string;
  skip_fee?: boolean;
  source_transaction_id?: string | null;
  transfer_group?: string | null;
  stripe_processing_fee_cents?: number | null;
  items?: { transaction_id?: string; asset_id: string; price_cents: number }[];
}

export interface TransferResult {
  success: boolean;
  error?: string;
  transfer_id?: string;
  sale_total_cents?: number;
  net_after_stripe_cents?: number;
  platform_fee_percent?: number;
  platform_fee_cents?: number;
  stripe_processing_fee_cents?: number;
  royalty_cents?: number;
  amount_transferred?: number;
}

const STRIPE_PERCENT_FEE_BPS = 290;
const STRIPE_FIXED_FEE_CENTS = 30;

function calculateStripeProcessingFeeCents(amountCents: number) {
  if (amountCents <= 0) return 0;
  return Math.round(
    (amountCents * STRIPE_PERCENT_FEE_BPS) / 10_000 + STRIPE_FIXED_FEE_CENTS,
  );
}

function allocateProportionalTotal(weights: number[], total: number) {
  if (weights.length === 0) return [];
  if (total <= 0) return weights.map(() => 0);

  const weightTotal = weights.reduce((sum, weight) => sum + Math.max(0, weight), 0);
  if (weightTotal <= 0) return weights.map(() => 0);

  const rawShares = weights.map((weight) => (Math.max(0, weight) * total) / weightTotal);
  const baseShares = rawShares.map((share) => Math.floor(share));
  let remainder = total - baseShares.reduce((sum, share) => sum + share, 0);

  const rankedIndexes = rawShares
    .map((share, index) => ({ index, fraction: share - Math.floor(share) }))
    .sort((a, b) => b.fraction - a.fraction);

  for (const { index } of rankedIndexes) {
    if (remainder <= 0) break;
    baseShares[index] += 1;
    remainder -= 1;
  }

  return baseShares;
}

async function upsertSellerPayoutRows(args: {
  items: {
    transaction_id?: string;
    asset_id: string;
    price_cents: number;
    platform_fee_cents?: number;
    stripe_processing_fee_cents?: number;
    royalty_cents?: number;
    seller_payout_cents?: number;
  }[];
  seller_id: string;
  stripe_account_id: string | null;
  platform_fee_total_cents: number;
  stripe_processing_fee_total_cents: number;
  royalty_total_cents: number;
  status: "pending" | "paid" | "failed";
  stripe_transfer_id?: string | null;
  failure_reason?: string | null;
}) {
  const {
    items,
    seller_id,
    stripe_account_id,
    platform_fee_total_cents,
    stripe_processing_fee_total_cents,
    royalty_total_cents,
    status,
    stripe_transfer_id,
    failure_reason,
  } = args;

  const payoutItems = items.filter((item) => item.transaction_id);
  if (payoutItems.length === 0) return;

  const grossTotal = payoutItems.reduce(
    (sum, item) => sum + (item.price_cents || 0),
    0,
  );
  if (grossTotal <= 0) return;

  const weights = payoutItems.map((item) => item.price_cents || 0);
  const platformFeeShares = allocateProportionalTotal(
    weights,
    platform_fee_total_cents,
  );
  const processingFeeShares = allocateProportionalTotal(
    weights,
    stripe_processing_fee_total_cents,
  );
  const royaltyShares = allocateProportionalTotal(weights, royalty_total_cents);

  const rows = payoutItems.map((item, index) => {
    const gross = item.price_cents || 0;
    const platformFee =
      typeof item.platform_fee_cents === "number"
        ? item.platform_fee_cents
        : (platformFeeShares[index] || 0);
    const processingFee =
      typeof item.stripe_processing_fee_cents === "number"
        ? item.stripe_processing_fee_cents
        : (processingFeeShares[index] || 0);
    const royalty =
      typeof item.royalty_cents === "number"
        ? item.royalty_cents
        : (royaltyShares[index] || 0);
    const sellerPayout =
      typeof item.seller_payout_cents === "number"
        ? item.seller_payout_cents
        : Math.max(0, gross - platformFee - processingFee - royalty);

    return {
      transaction_id: item.transaction_id!,
      seller_id,
      stripe_account_id,
      stripe_transfer_id: index === 0 ? stripe_transfer_id || null : null,
      gross_amount_cents: gross,
      platform_fee_cents: platformFee,
      royalty_cents: royalty,
      seller_payout_cents: sellerPayout,
      currency: "usd",
      status,
      failure_reason: failure_reason || null,
      paid_at: status === "paid" ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    };
  });

  const { error } = await supabaseAdmin
    .from("seller_payouts")
    .upsert(rows, { onConflict: "transaction_id" });

  if (error) {
    console.error("❌ Failed to upsert seller_payouts rows:", error);
  }
}

/**
 * Splits a sale: platform fee stays, the original creator's royalty is recorded
 * and (if they're Stripe-connected) paid, and the remainder is transferred to
 * the seller. Callable directly from server code — no HTTP self-call.
 *
 * Royalties are recorded as 'pending' BEFORE the seller Stripe check, so the
 * original creator's cut is never lost even if the seller isn't onboarded.
 */
export async function transferToSeller(
  params: TransferParams,
): Promise<TransferResult> {
  const {
    seller_id,
    amount_cents,
    asset_id,
    skip_fee,
    source_transaction_id,
    transfer_group,
    stripe_processing_fee_cents,
    items,
  } = params;

  console.log("💸 Transfer request:", {
    seller_id,
    amount_cents,
    asset_id,
    skip_fee,
    source_transaction_id,
    transfer_group,
    itemCount: items?.length || 0,
  });

  if (!seller_id || !amount_cents) {
    return { success: false, error: "Missing seller_id or amount_cents" };
  }

  // Platform fee — single source of truth.
  // skip_fee=true is for callers (e.g. bundle complete) that already deducted it.
  const feePercent = skip_fee ? 0 : await getPlatformFeePercent();

  // ── Creator royalty split ──
  const saleItems: { transaction_id?: string; asset_id: string; price_cents: number }[] =
    Array.isArray(items) && items.length > 0
      ? items
      : asset_id
        ? [{ asset_id, price_cents: amount_cents }]
        : [];

  const stripeProcessingFeeCents =
    typeof stripe_processing_fee_cents === "number" &&
    Number.isFinite(stripe_processing_fee_cents)
      ? Math.max(0, Math.round(stripe_processing_fee_cents))
      : calculateStripeProcessingFeeCents(amount_cents);
  const saleItemProcessingFeeShares = allocateProportionalTotal(
    saleItems.map((item) => item.price_cents || 0),
    stripeProcessingFeeCents,
  );

  let totalRoyaltyCents = 0;
  let platformFeeCents = 0;
  let netAfterStripeCents = 0;
  let netAfterRoyaltyCents = 0;
  const royalties: {
    creatorId: string;
    assetId: string;
    assetTitle: string;
    salePrice: number;
    royaltyCents: number;
    payoutRowId?: string | null;
  }[] = [];

  const royaltyPercent =
    !skip_fee && saleItems.length > 0 ? await getRoyaltyPercent() : 0;
  const assetIds = saleItems.map((i) => i.asset_id).filter(Boolean);
  const { data: assetRows } =
    assetIds.length > 0
      ? await supabaseAdmin
          .from("assets")
          .select(
            "id, title, owner_id, origin_creator_id, origin_license, root_asset_id, root_creator_id, upstream_royalty_required",
          )
          .in("id", assetIds)
      : { data: [] as any[] };
  const assetMap = new Map((assetRows || []).map((a: any) => [a.id, a]));

  const payoutLineItems = saleItems.map((item, index) => {
    const processingFeeCents = saleItemProcessingFeeShares[index] || 0;
    const itemNetAfterStripeCents = Math.max(
      0,
      (item.price_cents || 0) - processingFeeCents,
    );

    const asset = assetMap.get(item.asset_id);
    let itemRoyaltyCents = 0;
    const royaltyRecipientId = getUpstreamRoyaltyRecipientId(
      asset as AssetLineageRecord,
    );

    if (
      !skip_fee &&
      assetHasUpstreamCommercialObligation(asset as AssetLineageRecord) &&
      royaltyRecipientId &&
      royaltyRecipientId !== seller_id
    ) {
      itemRoyaltyCents = Math.floor(
        (itemNetAfterStripeCents * royaltyPercent) / 100,
      );
      if (itemRoyaltyCents > 0) {
        royalties.push({
          creatorId: royaltyRecipientId,
          assetId: item.asset_id,
          assetTitle: asset.title || "your asset",
          salePrice: item.price_cents,
          royaltyCents: itemRoyaltyCents,
        });
      }
    }

    const itemNetAfterRoyaltyCents = Math.max(
      0,
      itemNetAfterStripeCents - itemRoyaltyCents,
    );
    const itemPlatformFeeCents = skip_fee
      ? 0
      : Math.floor((itemNetAfterRoyaltyCents * feePercent) / 100);

    netAfterStripeCents += itemNetAfterStripeCents;
    netAfterRoyaltyCents += itemNetAfterRoyaltyCents;
    platformFeeCents += itemPlatformFeeCents;
    totalRoyaltyCents += itemRoyaltyCents;

    return {
      ...item,
      stripe_processing_fee_cents: processingFeeCents,
      platform_fee_cents: itemPlatformFeeCents,
      royalty_cents: itemRoyaltyCents,
      seller_payout_cents: Math.max(
        0,
        (item.price_cents || 0) -
          processingFeeCents -
          itemPlatformFeeCents -
          itemRoyaltyCents,
      ),
    };
  });

  const sellerPayout = payoutLineItems.reduce(
    (sum, item) => sum + (item.seller_payout_cents || 0),
    0,
  );

  console.log("[marketplace payout] transferToSeller.calculated", {
    sellerId: seller_id,
    assetId: asset_id,
    sourceTransactionId: source_transaction_id,
    transferGroup: transfer_group,
    saleItemCount: payoutLineItems.length,
    grossAmountCents: amount_cents,
    stripeProcessingFeeCents,
    royaltyCents: totalRoyaltyCents,
    platformFeeCents,
    sellerPayoutCents: sellerPayout,
    transactionIds: payoutLineItems
      .map((item) => item.transaction_id)
      .filter(Boolean),
  });

  for (const lineItem of payoutLineItems) {
    if (!lineItem.transaction_id) continue;
    const { error: txUpdateError } = await supabaseAdmin
      .from("transactions")
      .update({
        platform_fee_cents: lineItem.platform_fee_cents || 0,
        royalty_basis_cents: Math.max(
          0,
          (lineItem.price_cents || 0) - (lineItem.stripe_processing_fee_cents || 0),
        ),
        royalty_cents: lineItem.royalty_cents || 0,
      })
      .eq("id", lineItem.transaction_id);
    if (txUpdateError) {
      console.error("❌ Failed to sync transaction fee:", txUpdateError);
    }
  }

  // ── Record every royalty as 'pending' up-front (before the Stripe check) ──
  for (const r of royalties) {
    const { data: payoutRow, error: payoutErr } = await supabaseAdmin
      .from("royalty_payouts")
      .insert({
        original_creator_id: r.creatorId,
        seller_id,
        asset_id: r.assetId,
        sale_price_cents: r.salePrice,
        royalty_cents: r.royaltyCents,
        stripe_transfer_id: null,
        status: "pending",
      })
      .select("id")
      .single();
    if (payoutErr) {
      console.error("❌ Failed to record royalty payout:", payoutErr);
    }
    r.payoutRowId = payoutRow?.id ?? null;

    // Notify the original creator that they earned a royalty.
    createNotification({
      user_id: r.creatorId,
      type: "royalty_earned",
      title: "💰 Royalty earned",
      body: `You earned $${(r.royaltyCents / 100).toFixed(2)} from a resale of "${r.assetTitle}"`,
      link: "/creator/earnings",
      metadata: { asset_id: r.assetId, royalty_cents: r.royaltyCents },
    });
  }

  // ── Seller's Stripe account ──
  const { data: profile } = await supabaseAdmin
    .from("profiles")
    .select("stripe_account_id, stripe_onboarding_status")
    .eq("id", seller_id)
    .single();

  if (!profile?.stripe_account_id) {
    console.log("⚠️ Seller has no Stripe account");
    await upsertSellerPayoutRows({
      items: payoutLineItems,
      seller_id,
      stripe_account_id: null,
      platform_fee_total_cents: platformFeeCents,
      stripe_processing_fee_total_cents: stripeProcessingFeeCents,
      royalty_total_cents: totalRoyaltyCents,
      status: "pending",
      failure_reason: "Seller not connected to Stripe",
    });
    return { success: false, error: "Seller not connected" };
  }

  let sellerStripeStatus = profile.stripe_onboarding_status;

  if (sellerStripeStatus !== "completed") {
    try {
      const account = await stripe.accounts.retrieve(profile.stripe_account_id);
      const isCompleted =
        account.charges_enabled === true && account.payouts_enabled === true;

      if (isCompleted) {
        sellerStripeStatus = "completed";
        await supabaseAdmin
          .from("profiles")
          .update({
            stripe_onboarding_status: "completed",
            stripe_connected_at: new Date().toISOString(),
          })
          .eq("id", seller_id);
      }
    } catch (accountError) {
      console.error("❌ Failed to refresh seller Stripe status:", accountError);
    }
  }

  if (sellerStripeStatus !== "completed") {
    console.log("⚠️ Seller Stripe incomplete");
    await upsertSellerPayoutRows({
      items: payoutLineItems,
      seller_id,
      stripe_account_id: profile.stripe_account_id,
      platform_fee_total_cents: platformFeeCents,
      stripe_processing_fee_total_cents: stripeProcessingFeeCents,
      royalty_total_cents: totalRoyaltyCents,
      status: "pending",
      failure_reason: "Seller Stripe onboarding incomplete",
    });
    return { success: false, error: "Seller Stripe incomplete" };
  }

  console.log("[marketplace payout] transferToSeller.seller_ready", {
    sellerId: seller_id,
    stripeAccountId: profile.stripe_account_id,
    stripeStatus: sellerStripeStatus,
  });

  console.log(
    "💰 Sale total:",
    amount_cents,
    "| Platform fee:",
    platformFeeCents,
    "| Stripe fee:",
    stripeProcessingFeeCents,
    "| Royalty:",
    totalRoyaltyCents,
    "| Seller gets:",
    sellerPayout,
  );

  // Transfer the seller's net after platform fee, Stripe fee, and royalties.
  let transfer: Stripe.Response<Stripe.Transfer>;
  try {
    console.log("[marketplace payout] transferToSeller.creating_transfer", {
      sellerId: seller_id,
      stripeAccountId: profile.stripe_account_id,
      sourceTransactionId: source_transaction_id,
      transferGroup: transfer_group,
      amountCents: sellerPayout,
    });
    transfer = await stripe.transfers.create({
      amount: sellerPayout,
      currency: "usd",
      destination: profile.stripe_account_id,
      description: `Payout for asset ${asset_id}`,
      source_transaction: source_transaction_id || undefined,
      transfer_group: transfer_group || undefined,
    });
  } catch (error: any) {
    await upsertSellerPayoutRows({
      items: payoutLineItems,
      seller_id,
      stripe_account_id: profile.stripe_account_id,
      platform_fee_total_cents: platformFeeCents,
      stripe_processing_fee_total_cents: stripeProcessingFeeCents,
      royalty_total_cents: totalRoyaltyCents,
      status: "failed",
      failure_reason: error?.message || "Stripe transfer failed",
    });
    console.error("[marketplace payout] transferToSeller.transfer_failed", {
      sellerId: seller_id,
      stripeAccountId: profile.stripe_account_id,
      sourceTransactionId: source_transaction_id,
      transferGroup: transfer_group,
      amountCents: sellerPayout,
      error: error?.message || "Stripe transfer failed",
    });
    throw error;
  }

  console.log("✅ Seller transfer created:", transfer.id);
  console.log("[marketplace payout] transferToSeller.transfer_created", {
    sellerId: seller_id,
    stripeAccountId: profile.stripe_account_id,
    transferId: transfer.id,
    sourceTransactionId: source_transaction_id,
    transferGroup: transfer_group,
    amountCents: sellerPayout,
  });
  await upsertSellerPayoutRows({
    items: payoutLineItems,
    seller_id,
    stripe_account_id: profile.stripe_account_id,
    platform_fee_total_cents: platformFeeCents,
    stripe_processing_fee_total_cents: stripeProcessingFeeCents,
    royalty_total_cents: totalRoyaltyCents,
    status: "paid",
    stripe_transfer_id: transfer.id,
  });

  try {
    const [{ data: sellerAuth }, { data: sellerProfile }] = await Promise.all([
      supabaseAdmin.auth.admin.getUserById(seller_id),
      supabaseAdmin
        .from("profiles")
        .select("display_name")
        .eq("id", seller_id)
        .maybeSingle(),
    ]);

    const sellerEmail = sellerAuth?.user?.email;
    if (sellerEmail) {
      await sendSellerPayoutEmail({
        to: sellerEmail,
        sellerName: sellerProfile?.display_name || "",
        grossAmountCents: amount_cents,
        stripeFeeCents: stripeProcessingFeeCents,
        netAfterStripeCents,
        netAfterRoyaltyCents,
        platformFeePercent: feePercent,
        platformFeeCents,
        royaltyCents: totalRoyaltyCents,
        payoutCents: sellerPayout,
      });
    }
  } catch (emailError) {
    console.error("❌ Seller payout email failed:", emailError);
  }

  // ── Pay each original creator their royalty; flip its row to 'paid' ──
  for (const r of royalties) {
    try {
      const { data: creatorProfile } = await supabaseAdmin
        .from("profiles")
        .select("stripe_account_id, stripe_onboarding_status")
        .eq("id", r.creatorId)
        .single();
      if (
        creatorProfile?.stripe_account_id &&
        creatorProfile.stripe_onboarding_status === "completed"
      ) {
        const royaltyTransfer = await stripe.transfers.create({
          amount: r.royaltyCents,
          currency: "usd",
          destination: creatorProfile.stripe_account_id,
          description: `Creator royalty for asset ${r.assetId}`,
          source_transaction: source_transaction_id || undefined,
          transfer_group: transfer_group || undefined,
        });
        if (r.payoutRowId) {
          await supabaseAdmin
            .from("royalty_payouts")
            .update({
              stripe_transfer_id: royaltyTransfer.id,
              status: "paid",
            })
            .eq("id", r.payoutRowId);
        }
        console.log(
          `✅ Royalty paid to creator ${r.creatorId}: $${r.royaltyCents / 100}`,
        );
      } else {
        console.log(
          `⚠️ Creator ${r.creatorId} has no Stripe — royalty stays pending`,
        );
      }
    } catch (e) {
      console.error("❌ Royalty transfer failed — royalty stays pending:", e);
    }
  }

  return {
    success: true,
    transfer_id: transfer.id,
    sale_total_cents: amount_cents,
    net_after_stripe_cents: netAfterStripeCents,
    platform_fee_percent: feePercent,
    platform_fee_cents: platformFeeCents,
    stripe_processing_fee_cents: stripeProcessingFeeCents,
    royalty_cents: totalRoyaltyCents,
    amount_transferred: sellerPayout,
  };
}
