import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { getPlatformFeePercent } from "@/app/api/admin/platform-fee/route";
import { userIdFromRequest } from "@/lib/blueprintAccess";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: "2025-12-15.clover" as any,
  maxNetworkRetries: 2,
  timeout: 20000,
});

/**
 * POST /api/blueprints/[id]/purchase
 *
 * Opens checkout for a standalone (paid) blueprint. Included blueprints never
 * reach here — they unlock with the listing they hang off.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const authHeader = req.headers.get("authorization");
    const userId = await userIdFromRequest(authHeader);
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: userData } = await supabaseAdmin.auth.getUser(
      authHeader!.replace("Bearer ", ""),
    );
    const buyerEmail = userData?.user?.email || undefined;

    const { data: blueprint } = await supabaseAdmin
      .from("blueprints")
      .select("*")
      .eq("id", id)
      .eq("is_published", true)
      .maybeSingle();

    if (!blueprint) {
      return NextResponse.json({ error: "Blueprint not found" }, { status: 404 });
    }

    if (blueprint.access_mode !== "paid" || blueprint.price_cents <= 0) {
      return NextResponse.json(
        { error: "This blueprint is included with its listing, not sold separately" },
        { status: 400 },
      );
    }

    if (blueprint.creator_id === userId) {
      return NextResponse.json(
        { error: "You already own this blueprint" },
        { status: 400 },
      );
    }

    const { data: existing } = await supabaseAdmin
      .from("blueprint_purchases")
      .select("id, status")
      .eq("blueprint_id", id)
      .eq("buyer_id", userId)
      .maybeSingle();

    if (existing?.status === "paid") {
      return NextResponse.json(
        { error: "You already own this blueprint" },
        { status: 400 },
      );
    }

    const feePercent = await getPlatformFeePercent();

    const paymentIntent = await stripe.paymentIntents.create({
      amount: blueprint.price_cents,
      currency: "usd",
      automatic_payment_methods: { enabled: true },
      receipt_email: buyerEmail,
      metadata: {
        kind: "blueprint_purchase",
        blueprint_id: id,
        buyer_id: userId,
        seller_id: blueprint.creator_id,
        platform_fee_percent: String(feePercent),
      },
    });

    // Re-opening checkout after an abandoned attempt reuses the row, so the
    // unique (blueprint_id, buyer_id) pair stays one purchase.
    const { error: upsertError } = await supabaseAdmin
      .from("blueprint_purchases")
      .upsert(
        {
          blueprint_id: id,
          buyer_id: userId,
          seller_id: blueprint.creator_id,
          price_cents: blueprint.price_cents,
          stripe_payment_intent_id: paymentIntent.id,
          status: "pending",
        },
        { onConflict: "blueprint_id,buyer_id" },
      );

    if (upsertError) {
      return NextResponse.json({ error: upsertError.message }, { status: 500 });
    }

    return NextResponse.json({
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      amount_cents: blueprint.price_cents,
    });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
