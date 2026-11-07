import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { loadOwnedCampaign } from "@/lib/campaigns/data";
import { badRequest, errorResponse, notFound, readBody, requireUser, validId } from "@/lib/campaigns/http";
import { fulfillCampaignPayment } from "@/lib/campaigns/payments";

/**
 * POST /api/campaigns/:id/payment — { payment_intent_id }
 * The browser finished confirmPayment. Stripe is asked whether it really
 * succeeded; the webhook does the same, and whichever comes second is a no-op.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { id } = await params;
  if (!validId(id)) return notFound();
  const { payment_intent_id: intentId } = await readBody(req);
  if (typeof intentId !== "string" || !intentId.startsWith("pi_")) return badRequest("Missing payment.");
  try {
    const campaign = await loadOwnedCampaign(caller.userId, id);
    if (!campaign) return notFound("Campaign not found.");
    const { data: payment } = await supabaseAdmin
      .from("campaign_payments")
      .select("id")
      .eq("campaign_id", campaign.id)
      .eq("stripe_payment_intent_id", intentId)
      .maybeSingle();
    if (!payment) return notFound("Payment not found.");
    const result = await fulfillCampaignPayment(intentId);
    return NextResponse.json(result);
  } catch (error) {
    return errorResponse(error, "confirm campaign payment");
  }
}
