import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { getPlatformFeePercent } from "@/app/api/admin/platform-fee/route";
import { stripe } from "@/lib/stripe";
import { transferToSeller } from "@/lib/transferToSeller";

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

// Called client-side after Stripe payment succeeds
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const authHeader = req.headers.get("authorization");
    const token = authHeader?.replace("Bearer ", "");
    if (!token) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { data: userData } = await supabaseAdmin.auth.getUser(token);
    if (!userData?.user) return NextResponse.json({ error: "Invalid user" }, { status: 401 });

    const userId = userData.user.id;
    const { stripe_payment_intent_id } = await req.json();

    // Fetch bundle
    const { data: bundle } = await supabaseAdmin
      .from("bundles")
      .select("*")
      .eq("id", id)
      .single();

    if (!bundle) return NextResponse.json({ error: "Bundle not found" }, { status: 404 });

    // Mark bundle purchase as paid
    await supabaseAdmin
      .from("bundle_purchases")
      .update({ status: "paid" })
      .eq("bundle_id", id)
      .eq("buyer_id", userId)
      .eq("status", "pending");

    // Fetch asset details for purchased_assets inserts
    const { data: assets } = await supabaseAdmin
      .from("assets")
      .select("id, price_cents, owner_id")
      .in("id", bundle.asset_ids);

    if (assets && assets.length > 0) {
      // Insert each asset into purchased_assets (ownership)
      const purchasedRows = assets.map((asset) => ({
        buyer_id: userId,
        seller_id: asset.owner_id,
        asset_id: asset.id,
        listing_id: null,
        purchase_price: asset.price_cents,
        purchased_at: new Date().toISOString(),
      }));

      await supabaseAdmin
        .from("purchased_assets")
        .upsert(purchasedRows, { onConflict: "buyer_id,asset_id", ignoreDuplicates: true });

      // Update purchases_count on each asset
      for (const asset of assets) {
        try {
          const { error: rpcErr } = await supabaseAdmin.rpc("increment_purchases_count", { asset_id: asset.id });
          if (rpcErr) throw rpcErr;
        } catch {
          await supabaseAdmin
            .from("assets")
            .update({ purchases_count: (asset as any).purchases_count + 1 })
            .eq("id", asset.id);
        }
      }

      const itemWeights = assets.map((asset) => asset.price_cents || 0);
      const allocatedBundleAmounts = allocateProportionalTotal(
        itemWeights,
        bundle.total_price_cents,
      );
      const feePercent = await getPlatformFeePercent();
      const platformFeeCents = Math.floor(
        (bundle.total_price_cents * feePercent) / 100,
      );

      // Log transaction
      await supabaseAdmin.from("transactions").insert({
        buyer_id: userId,
        creator_id: bundle.creator_id,
        listing_id: null,
        stripe_payment_intent_id: stripe_payment_intent_id || null,
        amount_cents: bundle.total_price_cents,
        platform_fee_cents: platformFeeCents,
        currency: "usd",
        status: "paid",
      });

      // Transfer seller and royalty payouts from the original platform charge.
      try {
        const paymentIntent = stripe_payment_intent_id
          ? await stripe.paymentIntents.retrieve(stripe_payment_intent_id, {
              expand: ["latest_charge"],
            })
          : null;
        const latestCharge =
          paymentIntent?.latest_charge &&
          typeof paymentIntent.latest_charge !== "string"
            ? paymentIntent.latest_charge
            : null;

        await transferToSeller({
          seller_id: bundle.creator_id,
          amount_cents: bundle.total_price_cents,
          asset_id: bundle.asset_ids[0],
          source_transaction_id: latestCharge?.id || null,
          transfer_group: paymentIntent?.transfer_group || null,
          items: assets.map((asset, index) => ({
            asset_id: asset.id,
            price_cents: allocatedBundleAmounts[index] || 0,
          })),
        });
      } catch (transferErr) {
        console.warn("[bundle/complete] seller transfer failed:", transferErr);
      }
    }

    return NextResponse.json({ success: true });
  } catch (e: any) {
    console.error("[bundles/complete] error:", e);
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
