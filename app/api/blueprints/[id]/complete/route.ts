import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { fulfillBlueprintPurchase } from "@/lib/fulfillBlueprintPurchase";
import { userIdFromRequest } from "@/lib/blueprintAccess";

/**
 * POST /api/blueprints/[id]/complete
 *
 * Called from the client once Stripe confirms, so the buyer sees the unlocked
 * blueprint without waiting on the webhook. Fulfillment itself is idempotent —
 * whichever of the two lands first does the work.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const userId = await userIdFromRequest(req.headers.get("authorization"));
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { stripe_payment_intent_id } = await req.json().catch(() => ({}));
    if (!stripe_payment_intent_id) {
      return NextResponse.json(
        { error: "stripe_payment_intent_id is required" },
        { status: 400 },
      );
    }

    // The payment intent has to belong to this buyer's row on this blueprint,
    // or a stray id would let anyone flip someone else's purchase.
    const { data: purchase } = await supabaseAdmin
      .from("blueprint_purchases")
      .select("id, status")
      .eq("blueprint_id", id)
      .eq("buyer_id", userId)
      .eq("stripe_payment_intent_id", stripe_payment_intent_id)
      .maybeSingle();

    if (!purchase) {
      return NextResponse.json({ error: "Purchase not found" }, { status: 404 });
    }

    const result = await fulfillBlueprintPurchase(stripe_payment_intent_id);
    if (result.error) {
      return NextResponse.json({ error: result.error }, { status: 500 });
    }

    return NextResponse.json({ success: true, ...result });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
