import { NextResponse } from "next/server";
import Stripe from "stripe";
import { createClient } from "@supabase/supabase-js";
import { getPlatformFeePercent } from "@/app/api/admin/platform-fee/route";
import { getRoyaltyPercent } from "@/app/api/admin/royalty/route";
import {
  buildTransactionRoyaltySnapshot,
  validateAssetLicenseChange,
  type AssetLineageRecord,
  type LicenseTypeRecord,
} from "@/lib/licenseEnforcement";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

export async function POST(req: Request) {
  try {
    const secretKey = process.env.STRIPE_SECRET_KEY;

    if (!secretKey) {
      return NextResponse.json(
        {
          error: "Stripe key not configured",
        },
        { status: 500 },
      );
    }

    console.log("Secret Key loaded:", secretKey.substring(0, 8) + "...");

    const stripe = new Stripe(secretKey, {
      apiVersion: "2025-12-15.clover" as any, //2025-12-15.clover
      maxNetworkRetries: 2,
      timeout: 20000,
    });
    const { userId, items } = await req.json();
    console.log("User ID:", userId);
    console.log("Items:", items);

    const normalizedItems = Array.isArray(items) ? items : [];
    const resolvedItems = normalizedItems.map((item) => ({
      ...item,
      resolved_license_type_id:
        item?.license?.license_type?.id || item?.license?.id || null,
    }));
    const subtotalAmount = normalizedItems.reduce((sum, item) => {
      const price = Number(item?.price_cents) || 0;
      return sum + Math.max(0, price);
    }, 0);

    if (subtotalAmount <= 0) {
      return NextResponse.json(
        {
          error: "Invalid checkout amount",
        },
        { status: 400 },
      );
    }

    const itemsMissingLicenseType = resolvedItems.filter(
      (item) => !item.resolved_license_type_id,
    );
    if (itemsMissingLicenseType.length > 0) {
      console.error("Marketplace checkout blocked: missing license_type_id", {
        userId,
        items: itemsMissingLicenseType.map((item) => ({
          asset_id: item?.asset_id || null,
          title: item?.title || null,
          listing_id: item?.listing_id || null,
        })),
      });
      return NextResponse.json(
        {
          error:
            "One or more marketplace items are missing a license selection. Please reselect the license and try again.",
        },
        { status: 400 },
      );
    }

    const royaltyPercent = await getRoyaltyPercent();
    const validatedItems: Array<Record<string, any>> = [];

    for (const item of resolvedItems) {
      const assetId = item?.asset_id;
      const licenseTypeId = item?.resolved_license_type_id;

      if (!assetId || !licenseTypeId) {
        return NextResponse.json(
          { error: "Each checkout item must include an asset and license." },
          { status: 400 },
        );
      }

      const { data: asset, error: assetError } = await supabase
        .from("assets")
        .select(
          "id, owner_id, origin_creator_id, origin_license, root_asset_id, root_creator_id, upstream_royalty_required",
        )
        .eq("id", assetId)
        .maybeSingle();

      if (assetError || !asset) {
        // Distinguish a genuinely missing asset from a failed query — a schema
        // the code has outrun reads as "asset not found" otherwise.
        console.error("Marketplace checkout blocked: asset lookup failed", {
          assetId,
          dbError: assetError?.message || null,
        });
        return NextResponse.json(
          { error: "One or more checkout assets no longer exist." },
          { status: 404 },
        );
      }

      // `licenseTypeId` is a license_types id: it comes from
      // item.license.license_type.id, and transactions.license_type_id stores
      // it. The listing row in asset_licenses therefore has to be found by its
      // license_type_id, not by its own id.
      const assetLicenseColumns =
        "id, asset_id, is_available, license_type:license_types(id, slug, preserves_upstream_royalty)";

      let { data: assetLicense, error: assetLicenseError } = await supabase
        .from("asset_licenses")
        .select(assetLicenseColumns)
        .eq("asset_id", assetId)
        .eq("license_type_id", licenseTypeId)
        .maybeSingle();

      // A caller that sent the asset_licenses row id instead still resolves.
      if (!assetLicenseError && !assetLicense) {
        ({ data: assetLicense, error: assetLicenseError } = await supabase
          .from("asset_licenses")
          .select(assetLicenseColumns)
          .eq("asset_id", assetId)
          .eq("id", licenseTypeId)
          .maybeSingle());
      }

      const licenseType = Array.isArray((assetLicense as any)?.license_type)
        ? (assetLicense as any)?.license_type?.[0]
        : (assetLicense as any)?.license_type;

      if (
        assetLicenseError ||
        !assetLicense ||
        assetLicense.is_available !== true ||
        !licenseType?.id
      ) {
        console.error("Marketplace checkout blocked: license unavailable", {
          assetId,
          licenseTypeId,
          dbError: assetLicenseError?.message || null,
          found: Boolean(assetLicense),
          isAvailable: assetLicense?.is_available ?? null,
        });
        return NextResponse.json(
          { error: "One or more selected licenses are no longer available." },
          { status: 409 },
        );
      }

      const validation = validateAssetLicenseChange({
        asset: asset as AssetLineageRecord,
        requestedLicense: licenseType as LicenseTypeRecord,
      });

      if (!validation.allowed) {
        return NextResponse.json(
          { error: validation.error },
          { status: 409 },
        );
      }

      validatedItems.push({
        ...item,
        resolved_license_type_id: licenseType.id,
        royaltySnapshot: buildTransactionRoyaltySnapshot({
          asset: asset as AssetLineageRecord,
          royaltyPercent,
        }),
      });
    }

    const buyerEmail = userId
      ? (await supabase.auth.admin.getUserById(userId)).data?.user?.email || null
      : null;

    const feePercent = await getPlatformFeePercent();
    const platformFeeAmount = Math.floor((subtotalAmount * feePercent) / 100);
    const transferGroup = `asset_purchase_${crypto.randomUUID()}`;

    const paymentIntent = await stripe.paymentIntents.create({
      amount: subtotalAmount,
      currency: "usd",
      automatic_payment_methods: {
        enabled: true,
      },
      transfer_group: transferGroup,
      receipt_email: buyerEmail || undefined,
      // Tag the intent so the webhook knows this is a marketplace asset
      // purchase (vs. a credit pack / subscription).
      metadata: {
        kind: "asset_purchase",
        userId: userId || "",
        subtotal_cents: String(subtotalAmount),
        platform_fee_percent: String(feePercent),
        platform_fee_cents: String(platformFeeAmount),
        total_cents: String(subtotalAmount),
        transfer_group: transferGroup,
      },
    });
    console.log("SUCCESS: Payment intent created");

    // 🚀 Store transactions in database — use dynamic platform fee
    if (validatedItems.length > 0 && userId) {
      for (const item of validatedItems) {
        const { error: txError } = await supabase.from("transactions").insert({
          buyer_id: userId,
          creator_id: item.seller_id,
          asset_id: item.asset_id,
          license_type_id: item.resolved_license_type_id,
          listing_id:
            item.listing_id && item.listing_id !== item.asset_id
              ? item.listing_id
              : null,
          stripe_payment_intent_id: paymentIntent.id,
          amount_cents: item.price_cents,
          platform_fee_cents: Math.floor((item.price_cents * feePercent) / 100),
          currency: "usd",
          status: "pending",
          root_asset_id: item.royaltySnapshot.root_asset_id,
          root_creator_id: item.royaltySnapshot.root_creator_id,
          upstream_royalty_required: item.royaltySnapshot.upstream_royalty_required,
          royalty_recipient_id: item.royaltySnapshot.royalty_recipient_id,
          royalty_percent_snapshot: item.royaltySnapshot.royalty_percent_snapshot,
        });

        if (txError) {
          console.error("Transaction insert error:", txError);
        }
      }
      console.log("✅ Transactions stored in database");
    }

    return NextResponse.json({ clientSecret: paymentIntent.client_secret });
  } catch (error: any) {
    // Log the FULL error details
    console.error("=== FULL STRIPE ERROR ===");
    console.error("Message:", error.message);
    console.error("Type:", error.type);
    console.error("Code:", error.code);
    console.error("Full Error:", JSON.stringify(error, null, 2));
    console.error("========================");

    return NextResponse.json(
      {
        error: error.message || "Payment failed",
      },
      { status: 500 },
    );
  }
}
