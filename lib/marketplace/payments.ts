// Project payment (§42–44): the brand pays the approved quote in-app; on
// success Kaizora pays the creator through the existing Stripe Connect setup
// (same account checks and fee settings as marketplace sales), releases the
// unwatermarked master and activates the exclusive rights record.

import Stripe from "stripe";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { getPlatformFeePercent } from "@/app/api/admin/platform-fee/route";
import { estimateStripeFeeCents, projectPayoutSplit } from "@/lib/marketplace/rules";
import { MarketError, moveStatus, postMessage, projectFor, type ProjectRow } from "@/lib/marketplace/server";

let stripeClient: Stripe | null = null;
function stripe() {
  if (!process.env.STRIPE_SECRET_KEY) throw new MarketError(503, "Payments aren't configured on this server.");
  stripeClient ??= new Stripe(process.env.STRIPE_SECRET_KEY, { apiVersion: "2025-12-15.clover" as never });
  return stripeClient;
}

async function acceptedQuote(project: ProjectRow) {
  if (!project.accepted_quote_id) throw new MarketError(409, "This project has no approved quote.");
  const { data } = await supabaseAdmin.from("mp_quotes").select("*").eq("id", project.accepted_quote_id).single();
  if (!data) throw new MarketError(409, "The approved quote is missing.");
  return data;
}

/** Starts (or resumes) the brand's payment for the approved quote. */
export async function startPayment(userId: string, projectId: string) {
  const { project } = await projectFor(userId, projectId, ["brand"]);
  if (!["final_approval", "payment_processing"].includes(project.status)) {
    throw new MarketError(409, "Give final approval before paying.");
  }
  const quote = await acceptedQuote(project);

  // Resume an unfinished payment instead of creating a second one.
  const { data: existing } = await supabaseAdmin
    .from("mp_payments").select("*").eq("project_id", project.id).in("status", ["pending", "processing"]).maybeSingle();
  if (existing?.stripe_payment_intent_id) {
    const pi = await stripe().paymentIntents.retrieve(existing.stripe_payment_intent_id);
    if (pi.status !== "canceled") return { clientSecret: pi.client_secret, amountCents: existing.amount_cents };
  }

  const pi = await stripe().paymentIntents.create({
    amount: quote.amount_cents,
    currency: quote.currency || "usd",
    automatic_payment_methods: { enabled: true },
    transfer_group: `mp_${project.id}`,
    description: `Kaizora project: ${project.title}`.slice(0, 200),
    metadata: { kind: "mp_project", project_id: project.id, quote_id: quote.id, brand_id: project.brand_id },
  }, { idempotencyKey: `mp_${project.id}_${quote.id}_${existing?.id ?? "new"}` });

  if (existing) {
    await supabaseAdmin.from("mp_payments").update({ stripe_payment_intent_id: pi.id, status: "pending", error: null }).eq("id", existing.id);
  } else {
    const { error } = await supabaseAdmin.from("mp_payments").insert({
      project_id: project.id, quote_id: quote.id, amount_cents: quote.amount_cents, currency: quote.currency || "usd",
      status: "pending", stripe_payment_intent_id: pi.id,
    });
    if (error) throw new Error(error.message);
  }
  if (project.status === "final_approval") {
    await moveStatus(project, "payment_processing", userId, "Payment started", { payment_status: "pending" });
  }
  return { clientSecret: pi.client_secret, amountCents: quote.amount_cents };
}

/**
 * Called after the brand's card step (and safe to call again): checks the
 * payment with Stripe itself, then pays the creator and releases the work.
 */
export async function confirmPayment(userId: string | null, projectId: string) {
  const { project } = userId
    ? await projectFor(userId, projectId, ["brand"])
    : { project: (await supabaseAdmin.from("mp_projects").select("*").eq("id", projectId).single()).data as ProjectRow };
  const { data: payment } = await supabaseAdmin
    .from("mp_payments").select("*").eq("project_id", project.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!payment?.stripe_payment_intent_id) throw new MarketError(404, "No payment has been started for this project.");
  if (payment.status === "paid") return { status: "paid" as const };

  const pi = await stripe().paymentIntents.retrieve(payment.stripe_payment_intent_id, { expand: ["latest_charge.balance_transaction"] });
  if (pi.metadata?.project_id !== project.id || pi.amount !== payment.amount_cents) {
    throw new MarketError(409, "This payment doesn't belong to this project.");
  }
  if (pi.status === "processing") {
    await supabaseAdmin.from("mp_payments").update({ status: "processing" }).eq("id", payment.id);
    return { status: "processing" as const };
  }
  if (pi.status !== "succeeded") {
    const reason = pi.last_payment_error?.message ?? `Payment is ${pi.status.replace(/_/g, " ")}.`;
    await supabaseAdmin.from("mp_payments").update({ status: pi.status === "canceled" ? "failed" : "pending", error: reason }).eq("id", payment.id);
    await supabaseAdmin.from("mp_projects").update({ payment_status: "failed" }).eq("id", project.id);
    return { status: "failed" as const, error: reason };
  }

  // Claim the payment row so two confirmations can't pay the creator twice.
  const { data: claimed } = await supabaseAdmin
    .from("mp_payments").update({ status: "paid", paid_at: new Date().toISOString() })
    .eq("id", payment.id).neq("status", "paid").select("id").maybeSingle();
  if (!claimed) return { status: "paid" as const };

  const charge = typeof pi.latest_charge === "object" ? pi.latest_charge : null;
  const balance = charge && typeof charge.balance_transaction === "object" ? charge.balance_transaction : null;
  const split = projectPayoutSplit(pi.amount, balance?.fee ?? estimateStripeFeeCents(pi.amount), await getPlatformFeePercent());
  await supabaseAdmin.from("mp_payments").update({
    platform_fee_cents: split.platform_fee_cents, creator_amount_cents: split.creator_amount_cents,
  }).eq("id", payment.id);

  // Creator payout through Stripe Connect. A failure is recorded and does not undo the brand's paid status.
  const transferError = await payCreator(project, pi, split.creator_amount_cents, charge?.id ?? null, payment.id);

  await releaseWork(project);
  await postMessage(project.id, "system",
    `Payment received. The final version is released and exclusive rights are active.${transferError ? " The creator payout needs attention: " + transferError : ""}`,
    { decision: true });
  return { status: "paid" as const, payoutError: transferError };
}

async function payCreator(project: ProjectRow, pi: Stripe.PaymentIntent, amountCents: number, chargeId: string | null, paymentId: string): Promise<string | null> {
  if (!project.creator_id || amountCents <= 0) return null;
  const { data: profile } = await supabaseAdmin.from("profiles").select("stripe_account_id").eq("id", project.creator_id).maybeSingle();
  if (!profile?.stripe_account_id) {
    await supabaseAdmin.from("mp_payments").update({ error: "Creator has not connected Stripe payouts yet." }).eq("id", paymentId);
    return "the creator hasn't connected Stripe payouts yet.";
  }
  try {
    const account = await stripe().accounts.retrieve(profile.stripe_account_id);
    if (!account.charges_enabled || !account.payouts_enabled) throw new Error("Creator's Stripe account isn't fully set up.");
    const transfer = await stripe().transfers.create({
      amount: amountCents,
      currency: pi.currency,
      destination: profile.stripe_account_id,
      description: `Kaizora project ${project.id}`,
      source_transaction: chargeId ?? undefined,
      transfer_group: `mp_${project.id}`,
      metadata: { kind: "mp_project", project_id: project.id },
    }, { idempotencyKey: `mp_transfer_${paymentId}` });
    await supabaseAdmin.from("mp_payments").update({ stripe_transfer_id: transfer.id, error: null }).eq("id", paymentId);
    return null;
  } catch (error) {
    const message = (error as Error).message.slice(0, 300);
    await supabaseAdmin.from("mp_payments").update({ error: message }).eq("id", paymentId);
    return message;
  }
}

/** Unwatermarked master becomes available and the exclusive rights record activates (§43–44). */
async function releaseWork(project: ProjectRow) {
  const now = new Date().toISOString();
  const { data: deliverable } = await supabaseAdmin
    .from("mp_deliverables").select("id").eq("project_id", project.id).eq("status", "approved")
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (deliverable) await supabaseAdmin.from("mp_deliverables").update({ status: "released" }).eq("id", deliverable.id);

  const quote = await acceptedQuote(project);
  const { data: brief } = await supabaseAdmin.from("mp_briefs").select("content").eq("id", project.approved_brief_id!).maybeSingle();
  await supabaseAdmin.from("mp_rights").upsert({
    project_id: project.id,
    rights_holder_id: project.brand_id,
    creator_id: project.creator_id!,
    deliverable_id: deliverable?.id ?? null,
    license_type: "exclusive",
    usage_rights: quote.licensing_terms || (brief?.content as { licensing_requirements?: string } | null)?.licensing_requirements || "Exclusive rights to the final deliverable.",
    restrictions: "The creator keeps ownership of unrelated source materials, tools, prompts and reusable IP unless the agreement says otherwise.",
    status: "active",
    effective_at: now,
  }, { onConflict: "project_id" });

  const fresh = (await supabaseAdmin.from("mp_projects").select("*").eq("id", project.id).single()).data as ProjectRow;
  await moveStatus(fresh, "completed", null, "Paid; final version released; rights active", {
    payment_status: "paid", rights_status: "exclusive_active", completed_at: now,
  });
}
