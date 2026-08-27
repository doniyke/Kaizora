import { supabaseAdmin } from "@/lib/supabaseServer";
import { getPlatformFeePercent } from "@/app/api/admin/platform-fee/route";
import { transferToSeller } from "@/lib/transferToSeller";
import { createNotification } from "@/lib/notifications";

/**
 * Marks a standalone blueprint purchase paid and pays the creator.
 *
 * Both the Stripe webhook and the client-side confirmation call this, so the
 * pending-row check below is what keeps a double delivery from double-paying:
 * whichever arrives second finds nothing pending and returns `skipped`.
 */
export async function fulfillBlueprintPurchase(
  paymentIntentId: string,
): Promise<{ fulfilled: boolean; skipped: boolean; error?: string }> {
  const { data: purchase } = await supabaseAdmin
    .from("blueprint_purchases")
    .select("*")
    .eq("stripe_payment_intent_id", paymentIntentId)
    .eq("status", "pending")
    .maybeSingle();

  if (!purchase) return { fulfilled: false, skipped: true };

  const { error: markError } = await supabaseAdmin
    .from("blueprint_purchases")
    .update({ status: "paid", purchased_at: new Date().toISOString() })
    .eq("id", purchase.id)
    .eq("status", "pending");

  if (markError) {
    return { fulfilled: false, skipped: false, error: markError.message };
  }

  const { data: blueprint } = await supabaseAdmin
    .from("blueprints")
    .select("id, title, asset_id, bundle_id")
    .eq("id", purchase.blueprint_id)
    .maybeSingle();

  const feePercent = await getPlatformFeePercent();
  const platformFeeCents = Math.floor((purchase.price_cents * feePercent) / 100);

  // A blueprint has no asset of its own, so the transaction row carries the
  // parent asset when there is one and nothing when the parent is a bundle.
  await supabaseAdmin.from("transactions").insert({
    buyer_id: purchase.buyer_id,
    creator_id: purchase.seller_id,
    asset_id: blueprint?.asset_id || null,
    listing_id: null,
    stripe_payment_intent_id: paymentIntentId,
    amount_cents: purchase.price_cents,
    platform_fee_cents: platformFeeCents,
    currency: "usd",
    status: "paid",
  });

  if (purchase.seller_id) {
    try {
      await transferToSeller({
        seller_id: purchase.seller_id,
        amount_cents: purchase.price_cents,
        asset_id: blueprint?.asset_id || undefined,
      });
    } catch (err) {
      console.warn("[blueprint] seller transfer failed:", err);
    }

    await createNotification({
      user_id: purchase.seller_id,
      type: "new_sale",
      title: "Blueprint sold",
      body: `${blueprint?.title || "Your blueprint"} sold for $${(
        purchase.price_cents / 100
      ).toFixed(2)}.`,
      link: blueprint?.asset_id
        ? `/assets/${blueprint.asset_id}`
        : blueprint?.bundle_id
          ? `/marketplace/bundles/${blueprint.bundle_id}`
          : "/creator/earnings",
      metadata: { blueprint_id: purchase.blueprint_id },
    });
  }

  await createNotification({
    user_id: purchase.buyer_id,
    type: "purchase_confirmed",
    title: "Blueprint unlocked",
    body: `${blueprint?.title || "Your blueprint"} is now available in full.`,
    link: blueprint?.asset_id
      ? `/assets/${blueprint.asset_id}`
      : blueprint?.bundle_id
        ? `/marketplace/bundles/${blueprint.bundle_id}`
        : "/library",
    metadata: { blueprint_id: purchase.blueprint_id },
  });

  return { fulfilled: true, skipped: false };
}
