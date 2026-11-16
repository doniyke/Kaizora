// Money on a campaign.
//
//   The brand pays the agreed price when it hires, to KAIZORA's own Stripe
//   account, so nothing reaches the creator before the
//   work is approved.
//   Each piece the brand approves pays the creator that piece's share (the
//   price less KAIZORA's fee, split evenly) to their Stripe Connect account,
//   tied to the original charge with source_transaction (Charles 2026-11-16,
//   like Fiverr milestones: payApprovedPieces). The final release, or a
//   cancellation, pays only what is left (releasePayout).
//   A creator who withdraws before delivering anything means a full refund.
//
// The webhook and the browser both report a finished payment; the pending
// row is what keeps the second report from hiring twice.

import { stripe } from "@/lib/stripe";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { formatUsd } from "@/lib/campaigns/catalog";
import { creatorReceives } from "@/lib/campaigns/pricing";
import { pieceShareCents, remainingPayoutCents } from "@/lib/campaigns/piecePayRules";
import {
  listDeliverables,
  loadCampaign,
  type CampaignRow,
  type PaymentRow,
  type QuoteRow,
} from "@/lib/campaigns/data";
import { AGENT_LABELS, creatorJobLink, logEvent, notify } from "@/lib/campaigns/events";

export class CampaignPaymentError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "CampaignPaymentError";
  }
}

const OPEN_INTENT_STATUSES = new Set(["requires_payment_method", "requires_confirmation", "requires_action"]);

/**
 * A PaymentIntent for hiring the quote's creator. Re-opening checkout for the
 * same quote reuses the open intent, so an abandoned attempt never leaves two.
 */
export async function startCampaignPayment(
  campaign: CampaignRow,
  quote: QuoteRow,
  payerEmail: string | null,
): Promise<{ clientSecret: string; paymentIntentId: string; totalCents: number }> {
  if (quote.price_cents == null || quote.total_cents == null || quote.total_cents <= 0) {
    throw new CampaignPaymentError("This quote has no agreed price yet.");
  }

  const { data: pending } = await supabaseAdmin
    .from("campaign_payments")
    .select("*")
    .eq("campaign_id", campaign.id)
    .eq("quote_id", quote.id)
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (pending?.stripe_payment_intent_id) {
    const previous = await stripe.paymentIntents.retrieve(pending.stripe_payment_intent_id);
    // Paid a moment ago and not recorded yet: record it rather than charge again.
    if (previous.status === "succeeded") {
      await fulfillCampaignPayment(previous.id);
      throw new CampaignPaymentError("This payment already went through. Refresh the page.", 409);
    }
    if (previous.status === "processing") {
      throw new CampaignPaymentError("Your last payment is still processing. Give it a minute, then refresh.", 409);
    }
    if (pending.total_cents === quote.total_cents && OPEN_INTENT_STATUSES.has(previous.status) && previous.client_secret) {
      return { clientSecret: previous.client_secret, paymentIntentId: previous.id, totalCents: quote.total_cents };
    }
    // The price changed since: close the old checkout so it can't be paid as well.
    if (OPEN_INTENT_STATUSES.has(previous.status)) {
      await stripe.paymentIntents.cancel(previous.id).catch((error) =>
        console.error("[campaigns/payments] couldn't cancel the old intent", error),
      );
    }
  }

  const intent = await stripe.paymentIntents.create(
    {
      amount: quote.total_cents,
      currency: campaign.currency || "usd",
      automatic_payment_methods: { enabled: true },
      receipt_email: payerEmail ?? undefined,
      description: `KAIZORA campaign: ${campaign.name}`.slice(0, 300),
      transfer_group: `campaign_${campaign.id}`,
      metadata: {
        kind: "campaign_payment",
        campaign_id: campaign.id,
        quote_id: quote.id,
        brand_user_id: campaign.owner_id,
        creator_id: quote.creator_id,
      },
    },
    // A double click makes one intent, not two.
    { idempotencyKey: `campaign-pay-${quote.id}-${quote.total_cents}-${pending?.id ?? "new"}` },
  );

  if (pending) {
    await supabaseAdmin.from("campaign_payments").update({ status: "cancelled" }).eq("id", pending.id).eq("status", "pending");
  }
  const { error } = await supabaseAdmin.from("campaign_payments").insert({
    campaign_id: campaign.id,
    quote_id: quote.id,
    brand_user_id: campaign.owner_id,
    creator_id: quote.creator_id,
    price_cents: quote.price_cents,
    fee_cents: quote.fee_cents ?? 0,
    total_cents: quote.total_cents,
    currency: campaign.currency || "usd",
    stripe_payment_intent_id: intent.id,
    status: "pending",
  });
  if (error) throw new Error(`Could not record the payment: ${error.message}`);
  return { clientSecret: intent.client_secret!, paymentIntentId: intent.id, totalCents: quote.total_cents };
}

export type FulfillResult =
  | { fulfilled: true; campaignId: string }
  | { fulfilled: false; reason: string };

/**
 * The payment went through: hire the creator. Called by the webhook and by
 * the browser after confirmPayment — whichever is second finds nothing pending.
 */
export async function fulfillCampaignPayment(paymentIntentId: string): Promise<FulfillResult> {
  const { data: payment } = await supabaseAdmin
    .from("campaign_payments")
    .select("*")
    .eq("stripe_payment_intent_id", paymentIntentId)
    .maybeSingle();
  if (!payment) return { fulfilled: false, reason: "unknown payment" };
  // "cancelled" too: an old checkout that was replaced but still got paid.
  if (payment.status !== "pending" && payment.status !== "cancelled") {
    return { fulfilled: false, reason: `already ${payment.status}` };
  }

  // The browser's word isn't enough: ask Stripe.
  const intent = await stripe.paymentIntents.retrieve(paymentIntentId);
  if (intent.status !== "succeeded") return { fulfilled: false, reason: `intent is ${intent.status}` };
  const chargeId = typeof intent.latest_charge === "string" ? intent.latest_charge : intent.latest_charge?.id ?? null;

  const { data: marked } = await supabaseAdmin
    .from("campaign_payments")
    .update({ status: "paid", paid_at: new Date().toISOString(), stripe_charge_id: chargeId })
    .eq("id", payment.id)
    .in("status", ["pending", "cancelled"])
    .select("*")
    .maybeSingle();
  if (!marked) return { fulfilled: false, reason: "already handled" };

  const { hireCreator } = await import("@/lib/campaigns/hiring");
  const hired = await hireCreator(marked as PaymentRow);
  if (!hired) {
    // Paid for a campaign that moved on (cancelled, someone else hired): give it back.
    await refundPayment(marked as PaymentRow, "The campaign had moved on when the payment arrived.");
    return { fulfilled: false, reason: "campaign moved on; refunded" };
  }
  return { fulfilled: true, campaignId: marked.campaign_id };
}

export async function refundPayment(payment: PaymentRow, reason: string): Promise<void> {
  if (!payment.stripe_payment_intent_id || payment.status !== "paid") return;
  await stripe.refunds.create(
    { payment_intent: payment.stripe_payment_intent_id, metadata: { campaign_id: payment.campaign_id, reason: reason.slice(0, 450) } },
    { idempotencyKey: `campaign-refund-${payment.id}` },
  );
  await supabaseAdmin
    .from("campaign_payments")
    .update({ status: "refunded", payout_status: "refunded", refunded_at: new Date().toISOString() })
    .eq("id", payment.id);
}

/**
 * Gives part of the payment back to the brand (a cancellation that split it). All of it is a full
 * refund. Safe to call again with the same key: Stripe refunds once per key.
 */
export async function refundPart(payment: PaymentRow, cents: number, key: string, reason: string): Promise<void> {
  if (cents <= 0) return;
  if (cents >= payment.total_cents) return refundPayment(payment, reason);
  if (!payment.stripe_payment_intent_id || payment.status !== "paid") return;
  await stripe.refunds.create(
    { payment_intent: payment.stripe_payment_intent_id, amount: cents, metadata: { campaign_id: payment.campaign_id, reason: reason.slice(0, 450) } },
    { idempotencyKey: `campaign-refund-part-${key}` },
  );
  await supabaseAdmin
    .from("campaign_payments")
    .update({ refunded_cents: cents, refunded_at: new Date().toISOString() })
    .eq("id", payment.id);
}

/** The creator's connected account, if Stripe says it can take payouts. */
async function payoutAccount(creatorId: string): Promise<string | null> {
  const { data: profile } = await supabaseAdmin
    .from("profiles")
    .select("stripe_account_id, stripe_onboarding_status")
    .eq("id", creatorId)
    .maybeSingle();
  const accountId = profile?.stripe_account_id as string | null | undefined;
  if (!accountId) return null;
  if (profile?.stripe_onboarding_status === "completed") return accountId;
  try {
    const account = await stripe.accounts.retrieve(accountId);
    if (account.charges_enabled && account.payouts_enabled) {
      await supabaseAdmin.from("profiles").update({ stripe_onboarding_status: "completed" }).eq("id", creatorId);
      return accountId;
    }
  } catch (error) {
    console.error("[campaigns/payments] could not check the payout account", error);
  }
  return null;
}

export type PayoutOutcome = "paid" | "waiting_for_account" | "failed" | "skipped";

/** Pay the creator their share. Safe to call again: only a held, waiting or failed payout moves. */
export async function releasePayout(payment: PaymentRow): Promise<PayoutOutcome> {
  if (payment.status !== "paid") return "skipped";
  if (!["held", "waiting_for_account", "failed"].includes(payment.payout_status)) return "skipped";

  const { data: claimed } = await supabaseAdmin
    .from("campaign_payments")
    .update({ payout_status: "releasing" })
    .eq("id", payment.id)
    .in("payout_status", ["held", "waiting_for_account", "failed"])
    .select("id")
    .maybeSingle();
  if (!claimed) return "skipped";

  const campaign = await loadCampaign(payment.campaign_id);
  // A cancellation that split the payment pays its share; otherwise the creator's full share. Pieces
  // already paid (or on their way) come off it: this sends only what is left.
  const split = payment.payout_cents != null;
  const share = remainingPayoutCents(split ? payment.payout_cents! : creatorReceives(payment), await piecePayoutsTotal(payment.id));
  if (share === 0) {
    await supabaseAdmin
      .from("campaign_payments")
      .update({ payout_status: "paid", payout_error: null, released_at: new Date().toISOString() })
      .eq("id", payment.id);
    return "paid";
  }
  const accountId = await payoutAccount(payment.creator_id);
  if (!accountId) {
    await supabaseAdmin
      .from("campaign_payments")
      .update({ payout_status: "waiting_for_account", payout_error: "Payouts aren't set up yet." })
      .eq("id", payment.id);
    if (payment.payout_status !== "waiting_for_account") {
      await notify({
        userId: payment.creator_id,
        campaignId: payment.campaign_id,
        title: `Set up payouts to receive ${formatUsd(share)}`,
        body: `${campaign?.name ?? "Your campaign"} was ${split ? "cancelled; this is your share for the work done" : "approved"}. Connect a payout account and we'll send your payment straight away.`,
        link: "/creator/creatorSettings?tab=payouts",
        email: { subject: "Your campaign payment is waiting", action: "Set up payouts" },
      });
    }
    return "waiting_for_account";
  }

  try {
    const transfer = await stripe.transfers.create(
      {
        amount: share,
        currency: payment.currency || "usd",
        destination: accountId,
        transfer_group: `campaign_${payment.campaign_id}`,
        ...(payment.stripe_charge_id ? { source_transaction: payment.stripe_charge_id } : {}),
        description: `KAIZORA campaign: ${campaign?.name ?? payment.campaign_id}`.slice(0, 300),
        metadata: { kind: "campaign_payout", campaign_id: payment.campaign_id, payment_id: payment.id },
      },
      { idempotencyKey: `campaign-payout-${payment.id}` },
    );
    await supabaseAdmin
      .from("campaign_payments")
      .update({
        payout_status: "paid",
        stripe_transfer_id: transfer.id,
        payout_error: null,
        released_at: new Date().toISOString(),
      })
      .eq("id", payment.id);
    await logEvent(payment.campaign_id, {
      actor: "agent",
      actorLabel: AGENT_LABELS.delivery,
      kind: "payout_sent",
      message: `Sent ${formatUsd(share)} to the creator.`,
      data: { transfer_id: transfer.id },
    });
    await notify({
      userId: payment.creator_id,
      campaignId: payment.campaign_id,
      title: `You've been paid ${formatUsd(share)}`,
      body: `${split ? "Your share for the work done on" : "Payment for"} ${campaign?.name ?? "your campaign"} is on its way to your bank through Stripe.`,
      link: creatorJobLink(payment.campaign_id),
    });
    return "paid";
  } catch (error) {
    const message = (error as Error).message?.slice(0, 500) ?? "Transfer failed";
    console.error("[campaigns/payments] payout failed", error);
    await supabaseAdmin
      .from("campaign_payments")
      .update({ payout_status: "failed", payout_error: message })
      .eq("id", payment.id);
    return "failed";
  }
}

export async function paymentForQuote(quote: QuoteRow): Promise<PaymentRow | null> {
  const { data } = await supabaseAdmin
    .from("campaign_payments")
    .select("*")
    .eq("quote_id", quote.id)
    .eq("status", "paid")
    .maybeSingle();
  return (data as PaymentRow | null) ?? null;
}

// ── Pay per piece ────────────────────────────────────────────────────────────

const PIECES = "campaign_piece_payouts";

type PiecePayoutRow = {
  id: string;
  campaign_id: string;
  payment_id: string;
  deliverable_id: string;
  creator_id: string;
  amount_cents: number;
  status: "held" | "releasing" | "paid" | "waiting_for_account" | "failed";
  stripe_transfer_id: string | null;
  error: string | null;
  released_at: string | null;
};

/** Everything the approved pieces of this payment take (paid, or on their way). */
export async function piecePayoutsTotal(paymentId: string): Promise<number> {
  const { data, error } = await supabaseAdmin.from(PIECES).select("amount_cents").eq("payment_id", paymentId);
  if (error) throw new Error(`Could not read the piece payouts: ${error.message}`);
  return (data ?? []).reduce((sum, row) => sum + Number(row.amount_cents ?? 0), 0);
}

/** What was already sent for approved pieces (status paid), for the payment panels. */
export async function piecesPaidCents(paymentId: string): Promise<number> {
  const { data } = await supabaseAdmin.from(PIECES).select("amount_cents").eq("payment_id", paymentId).eq("status", "paid");
  return (data ?? []).reduce((sum, row) => sum + Number(row.amount_cents ?? 0), 0);
}

/** A piece's payout is waiting for the creator to set up payouts. */
export async function pieceWaitingForAccount(paymentId: string): Promise<boolean> {
  const { count } = await supabaseAdmin.from(PIECES).select("id", { count: "exact", head: true }).eq("payment_id", paymentId).eq("status", "waiting_for_account");
  return (count ?? 0) > 0;
}

/**
 * Pays the creator for every approved piece not paid yet (Charles 2026-11-16: approved and paid as
 * they are delivered). One row per piece, so a piece is never paid twice; a transfer that can't go
 * yet (no payout account, a Stripe error) is retried by the sweep. The whole payout is settled once
 * the payment's own payout has moved (final release, cancellation, refund): nothing more per piece.
 */
export async function payApprovedPieces(campaign: Pick<CampaignRow, "id" | "name">): Promise<number> {
  const { data: found } = await supabaseAdmin.from("campaign_payments").select("*").eq("campaign_id", campaign.id).eq("status", "paid").maybeSingle();
  const payment = found as PaymentRow | null;
  if (!payment || payment.payout_status !== "held") return 0;
  const [deliverables, { data: existing }] = await Promise.all([
    listDeliverables(campaign.id),
    supabaseAdmin.from(PIECES).select("deliverable_id").eq("payment_id", payment.id),
  ]);
  const done = new Set((existing ?? []).map((row) => row.deliverable_id as string));
  const creatorCents = creatorReceives(payment);
  let paid = 0;
  for (const [index, deliverable] of deliverables.entries()) {
    if (deliverable.status !== "approved" || done.has(deliverable.id)) continue;
    const { data: row, error } = await supabaseAdmin
      .from(PIECES)
      .insert({
        campaign_id: campaign.id,
        payment_id: payment.id,
        deliverable_id: deliverable.id,
        creator_id: payment.creator_id,
        amount_cents: pieceShareCents(creatorCents, deliverables.length, index),
      })
      .select("*")
      .single();
    if (error) {
      if (error.code === "23505") continue; // Another approval got there first.
      throw new Error(`Could not record the piece payout: ${error.message}`);
    }
    if ((await sendPiecePayout(row as PiecePayoutRow, payment, deliverable.title, campaign.name)) === "paid") paid += 1;
  }
  return paid;
}

/** One piece's transfer. Safe to call again: only a held, waiting or failed piece moves. */
async function sendPiecePayout(row: PiecePayoutRow, payment: PaymentRow, title: string, campaignName: string): Promise<PayoutOutcome> {
  const now = () => new Date().toISOString();
  const { data: claimed } = await supabaseAdmin
    .from(PIECES)
    .update({ status: "releasing", updated_at: now() })
    .eq("id", row.id)
    .in("status", ["held", "waiting_for_account", "failed"])
    .select("id")
    .maybeSingle();
  if (!claimed) return "skipped";
  if (row.amount_cents <= 0) {
    await supabaseAdmin.from(PIECES).update({ status: "paid", released_at: now(), updated_at: now() }).eq("id", row.id);
    return "paid";
  }

  const accountId = await payoutAccount(row.creator_id);
  if (!accountId) {
    await supabaseAdmin.from(PIECES).update({ status: "waiting_for_account", error: "Payouts aren't set up yet.", updated_at: now() }).eq("id", row.id);
    // One reminder per campaign while payouts aren't set up, not one per piece.
    const { count } = await supabaseAdmin.from(PIECES).select("id", { count: "exact", head: true }).eq("payment_id", payment.id).eq("status", "waiting_for_account");
    if (row.status !== "waiting_for_account" && (count ?? 0) <= 1) {
      await notify({
        userId: row.creator_id,
        campaignId: row.campaign_id,
        title: `Set up payouts to receive ${formatUsd(row.amount_cents)}`,
        body: `The brand approved ${title} on ${campaignName}. Connect a payout account and we'll send your payment straight away.`,
        link: "/creator/creatorSettings?tab=payouts",
        email: { subject: "Your campaign payment is waiting", action: "Set up payouts" },
      });
    }
    return "waiting_for_account";
  }

  try {
    const transfer = await stripe.transfers.create(
      {
        amount: row.amount_cents,
        currency: payment.currency || "usd",
        destination: accountId,
        transfer_group: `campaign_${row.campaign_id}`,
        ...(payment.stripe_charge_id ? { source_transaction: payment.stripe_charge_id } : {}),
        description: `KAIZORA campaign: ${campaignName} · ${title}`.slice(0, 300),
        metadata: { kind: "campaign_piece_payout", campaign_id: row.campaign_id, payment_id: payment.id, deliverable_id: row.deliverable_id },
      },
      { idempotencyKey: `campaign-piece-payout-${row.id}` },
    );
    await supabaseAdmin
      .from(PIECES)
      .update({ status: "paid", stripe_transfer_id: transfer.id, error: null, released_at: now(), updated_at: now() })
      .eq("id", row.id);
    await logEvent(row.campaign_id, {
      actor: "agent",
      actorLabel: AGENT_LABELS.delivery,
      kind: "payout_sent",
      message: `Sent ${formatUsd(row.amount_cents)} to the creator for ${title}.`,
      data: { transfer_id: transfer.id, deliverable_id: row.deliverable_id },
    });
    await notify({
      userId: row.creator_id,
      campaignId: row.campaign_id,
      title: `You've been paid ${formatUsd(row.amount_cents)} for ${title}`,
      body: `The brand approved ${title} on ${campaignName}. It's on its way to your bank through Stripe.`,
      link: creatorJobLink(row.campaign_id),
    });
    return "paid";
  } catch (error) {
    const message = (error as Error).message?.slice(0, 500) ?? "Transfer failed";
    console.error("[campaigns/payments] piece payout failed", error);
    await supabaseAdmin.from(PIECES).update({ status: "failed", error: message, updated_at: now() }).eq("id", row.id);
    return "failed";
  }
}

/** The sweep: pieces waiting for a payout account, or whose transfer failed, are tried again hourly. */
export async function retryPiecePayouts(): Promise<number> {
  const { data } = await supabaseAdmin
    .from(PIECES)
    .select("*")
    .in("status", ["waiting_for_account", "failed"])
    .lt("updated_at", new Date(Date.now() - 3_600_000).toISOString())
    .limit(20);
  let paid = 0;
  for (const row of (data ?? []) as PiecePayoutRow[]) {
    const [{ data: payment }, { data: deliverable }, campaign] = await Promise.all([
      supabaseAdmin.from("campaign_payments").select("*").eq("id", row.payment_id).maybeSingle(),
      supabaseAdmin.from("campaign_deliverables").select("title").eq("id", row.deliverable_id).maybeSingle(),
      loadCampaign(row.campaign_id),
    ]);
    // A payment refunded in full meanwhile pays nothing more.
    if (!payment || (payment as PaymentRow).status !== "paid") continue;
    if ((await sendPiecePayout(row, payment as PaymentRow, (deliverable?.title as string) ?? "a piece", campaign?.name ?? "your campaign")) === "paid") paid += 1;
  }
  return paid;
}
