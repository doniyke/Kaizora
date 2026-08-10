import { NextResponse } from "next/server";
import Stripe from "stripe";
import { createClient } from "@supabase/supabase-js";
import { getPlatformFeePercent } from "@/app/api/admin/platform-fee/route";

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

    const buyerEmail = userId
      ? (await supabase.auth.admin.getUserById(userId)).data?.user?.email || null
      : null;

    const feePercent = await getPlatformFeePercent();
    const platformFeeAmount = Math.floor((subtotalAmount * feePercent) / 100);
    const totalAmount = subtotalAmount + platformFeeAmount;

    const paymentIntent = await stripe.paymentIntents.create({
      amount: totalAmount,
      currency: "usd",
      automatic_payment_methods: {
        enabled: true,
      },
      receipt_email: buyerEmail || undefined,
      // Tag the intent so the webhook knows this is a marketplace asset
      // purchase (vs. a credit pack / subscription).
      metadata: {
        kind: "asset_purchase",
        userId: userId || "",
        subtotal_cents: String(subtotalAmount),
        platform_fee_percent: String(feePercent),
        platform_fee_cents: String(platformFeeAmount),
        total_cents: String(totalAmount),
      },
    });
    console.log("SUCCESS: Payment intent created");

    // 🚀 Store transactions in database — use dynamic platform fee
    if (normalizedItems.length > 0 && userId) {
      for (const item of normalizedItems) {
        const { error: txError } = await supabase.from("transactions").insert({
          buyer_id: userId,
          creator_id: item.seller_id,
          asset_id: item.asset_id,
          license_type_id:
            item.license?.license_type?.id || item.license?.id || null,
          listing_id:
            item.listing_id && item.listing_id !== item.asset_id
              ? item.listing_id
              : null,
          stripe_payment_intent_id: paymentIntent.id,
          amount_cents: item.price_cents,
          platform_fee_cents: Math.floor((item.price_cents * feePercent) / 100),
          currency: "usd",
          status: "pending",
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
