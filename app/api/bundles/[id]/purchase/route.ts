import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import Stripe from "stripe";
import {
  pickCompliantAssetLicense,
  type AssetLineageRecord,
} from "@/lib/licenseEnforcement";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: "2025-12-15.clover" as any,
  maxNetworkRetries: 2,
  timeout: 20000,
});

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
    const buyerEmail = userData.user.email || undefined;

    // Fetch bundle
    const { data: bundle, error: bundleErr } = await supabaseAdmin
      .from("bundles")
      .select("*")
      .eq("id", id)
      .eq("is_public", true)
      .single();

    if (bundleErr || !bundle) {
      return NextResponse.json({ error: "Bundle not found" }, { status: 404 });
    }

    // Check already purchased
    const { data: existing } = await supabaseAdmin
      .from("bundle_purchases")
      .select("id")
      .eq("bundle_id", id)
      .eq("buyer_id", userId)
      .eq("status", "paid")
      .maybeSingle();

    if (existing) {
      return NextResponse.json({ error: "Already purchased this bundle" }, { status: 400 });
    }

    const { data: assets, error: assetsError } = await supabaseAdmin
      .from("assets")
      .select(
        "id, owner_id, origin_creator_id, origin_license, root_asset_id, root_creator_id, upstream_royalty_required",
      )
      .in("id", bundle.asset_ids);

    if (assetsError || !assets || assets.length === 0) {
      return NextResponse.json(
        { error: "Bundle assets could not be loaded." },
        { status: 409 },
      );
    }

    const { data: bundleLicenses, error: bundleLicensesError } = await supabaseAdmin
      .from("asset_licenses")
      .select(
        "asset_id, is_available, price_override, license_type:license_types(id, slug, preserves_upstream_royalty)",
      )
      .in("asset_id", bundle.asset_ids)
      .eq("is_available", true);

    if (bundleLicensesError) {
      return NextResponse.json(
        { error: "Bundle license data could not be loaded." },
        { status: 409 },
      );
    }

    const licensesByAssetId = new Map<string, any[]>();
    for (const row of bundleLicenses || []) {
      const licenseType = Array.isArray((row as any).license_type)
        ? (row as any).license_type[0]
        : (row as any).license_type;
      const current = licensesByAssetId.get((row as any).asset_id) || [];
      current.push({
        id: licenseType?.id,
        slug: licenseType?.slug,
        preserves_upstream_royalty: licenseType?.preserves_upstream_royalty,
        price_override: (row as any).price_override,
        is_available: (row as any).is_available,
      });
      licensesByAssetId.set((row as any).asset_id, current);
    }

    for (const asset of assets) {
      const chosenLicense = pickCompliantAssetLicense({
        asset: asset as AssetLineageRecord,
        licenses: licensesByAssetId.get(asset.id) || [],
      });

      if (!chosenLicense?.id) {
        return NextResponse.json(
          {
            error:
              "One or more bundle assets do not have a valid license available for sale.",
          },
          { status: 409 },
        );
      }
    }

    const transferGroup = `bundle_purchase_${crypto.randomUUID()}`;

    // Create Stripe payment intent
    const paymentIntent = await stripe.paymentIntents.create({
      amount: bundle.total_price_cents,
      currency: "usd",
      automatic_payment_methods: { enabled: true },
      transfer_group: transferGroup,
      receipt_email: buyerEmail,
      metadata: {
        type: "bundle",
        bundle_id: id,
        buyer_id: userId,
        transfer_group: transferGroup,
      },
    });

    // Insert pending bundle purchase record
    await supabaseAdmin.from("bundle_purchases").insert({
      bundle_id: id,
      buyer_id: userId,
      amount_paid_cents: bundle.total_price_cents,
      stripe_payment_intent_id: paymentIntent.id,
      status: "pending",
    });

    return NextResponse.json({
      clientSecret: paymentIntent.client_secret,
      bundle_id: id,
      total_price_cents: bundle.total_price_cents,
    });
  } catch (e: any) {
    console.error("[bundles/purchase] error:", e);
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
