import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { getPlatformFeePercent } from "@/app/api/admin/platform-fee/route";
import { getRoyaltyPercent } from "@/app/api/admin/royalty/route";
import { stripe } from "@/lib/stripe";
import { transferToSeller } from "@/lib/transferToSeller";
import {
  buildTransactionRoyaltySnapshot,
  pickCompliantAssetLicense,
  type AssetLineageRecord,
} from "@/lib/licenseEnforcement";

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
      .select(
        "id, title, price_cents, owner_id, origin_creator_id, origin_license, root_asset_id, root_creator_id, upstream_royalty_required",
      )
      .in("id", bundle.asset_ids);

    if (assets && assets.length > 0) {
      const { data: assetLicenses, error: assetLicensesError } = await supabaseAdmin
        .from("asset_licenses")
        .select(
          "id, asset_id, price_override, is_available, license_type:license_types(id, slug, name, preserves_upstream_royalty)",
        )
        .in("asset_id", bundle.asset_ids)
        .eq("is_available", true);

      if (assetLicensesError) {
        return NextResponse.json(
          { error: assetLicensesError.message },
          { status: 409 },
        );
      }

      const licensesByAssetId = new Map<string, any[]>();
      for (const row of assetLicenses || []) {
        const licenseType = Array.isArray((row as any).license_type)
          ? (row as any).license_type[0]
          : (row as any).license_type;
        const current = licensesByAssetId.get((row as any).asset_id) || [];
        current.push({
          id: licenseType?.id,
          price_override: (row as any).price_override,
          is_available: (row as any).is_available,
          slug: licenseType?.slug,
          name: licenseType?.name,
          preserves_upstream_royalty: licenseType?.preserves_upstream_royalty,
        });
        licensesByAssetId.set((row as any).asset_id, current);
      }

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
      const royaltyPercent = await getRoyaltyPercent();
      const platformFeeCents = Math.floor(
        (bundle.total_price_cents * feePercent) / 100,
      );

      const transactionRows = assets.map((asset, index) => {
        const bundleLicense = pickCompliantAssetLicense({
          asset: asset as AssetLineageRecord,
          licenses: licensesByAssetId.get(asset.id) || [],
        });

        if (!bundleLicense?.id) {
          throw new Error(
            `Bundle asset ${asset.id} is missing a compliant marketplace license.`,
          );
        }

        return {
          buyer_id: userId,
          creator_id: asset.owner_id,
          asset_id: asset.id,
          license_type_id: bundleLicense.id,
          listing_id: null,
          stripe_payment_intent_id: stripe_payment_intent_id || null,
          amount_cents: allocatedBundleAmounts[index] || 0,
          platform_fee_cents: Math.floor(
            ((allocatedBundleAmounts[index] || 0) * feePercent) / 100,
          ),
          currency: "usd",
          status: "paid",
          ...buildTransactionRoyaltySnapshot({
            asset: asset as AssetLineageRecord,
            royaltyPercent,
          }),
        };
      });

      const { data: insertedTransactions, error: transactionError } =
        await supabaseAdmin
          .from("transactions")
          .insert(transactionRows)
          .select("id, asset_id, license_type_id, amount_cents");

      if (transactionError) {
        return NextResponse.json(
          { error: transactionError.message },
          { status: 500 },
        );
      }

      const purchasedLicenseRows = (insertedTransactions || []).map((txn) => {
        const licenseNumber = `KZR-BUNDLE-${txn.id.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
        return {
          license_number: licenseNumber,
          buyer_id: userId,
          asset_id: txn.asset_id,
          seller_id:
            assets.find((asset) => asset.id === txn.asset_id)?.owner_id || bundle.creator_id,
          license_type_id: txn.license_type_id,
          purchase_price: txn.amount_cents,
          purchased_at: new Date().toISOString(),
        };
      });

      if (purchasedLicenseRows.length > 0) {
        const { error: purchasedLicensesInsertError } = await supabaseAdmin
          .from("purchased_licenses")
          .upsert(purchasedLicenseRows, {
            onConflict: "buyer_id,asset_id,license_type_id",
            ignoreDuplicates: true,
          });

        if (purchasedLicensesInsertError) {
          return NextResponse.json(
            { error: purchasedLicensesInsertError.message },
            { status: 500 },
          );
        }
      }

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
            transaction_id:
              insertedTransactions?.find((txn) => txn.asset_id === asset.id)?.id,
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
