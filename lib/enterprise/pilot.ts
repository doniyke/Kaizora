// The paid one-month pilot (lib/enterprise/pilotRules.ts): paid by card on /enterprise, switched on by the Stripe
// webhook or by the buyer's return to the site, whichever comes first (enterprise_pilots.stripe_session_id is
// unique, so only one does). Switching on: the workspace (agency_accounts) for 30 days with the tier's seats,
// the tier's credits until the pilot ends, a notification and the access email.

import { after } from "next/server";
import { stripe } from "@/lib/stripe";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { getOrCreateStripeCustomerId } from "@/lib/stripeCustomer";
import { CREDIT_BUCKET_COLUMNS, buildCreditUpdate, getCreditBuckets } from "@/lib/creditBuckets";
import { createNotification } from "@/lib/notifications";
import { sendAgencyAccessGrantedEmail } from "@/lib/email";
import { profileFromUser } from "@/lib/profileRules";
import { PILOT_DAYS, pilotCreditExpiry, pilotEndsAt, pilotStartProblem, pilotTier, type PilotTier } from "@/lib/enterprise/pilotRules";

export class PilotError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "PilotError";
  }
}

const PILOT_KIND = "enterprise_pilot";

async function accountOf(userId: string) {
  const { data } = await supabaseAdmin.from("agency_accounts").select("*").eq("user_id", userId).maybeSingle();
  return data as { status: string; pilot_tier?: string | null; pilot_ends_at?: string | null; organization_name?: string | null } | null;
}

/** A Stripe Checkout page for the tier. The workspace switches on once it's paid. */
export async function startPilotCheckout(
  user: { id: string; email: string | null },
  tierKey: unknown,
  organizationName: string | null,
  baseUrl: string,
): Promise<{ url: string }> {
  const tier = pilotTier(tierKey);
  if (!tier) throw new PilotError("Pick a pilot: Budget, Standard or Pro.");
  if (!user.email) throw new PilotError("Your account needs an email address to pay by card.");
  const problem = pilotStartProblem(await accountOf(user.id), Date.now());
  if (problem) throw new PilotError(problem, 409);

  const customer = await getOrCreateStripeCustomerId(stripe, user.id, user.email);
  const metadata = { kind: PILOT_KIND, user_id: user.id, tier: tier.key, organization_name: (organizationName ?? "").slice(0, 160) };
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    customer,
    payment_method_types: ["card"],
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: tier.priceUsd * 100,
          product_data: {
            name: `KAIZORA ${tier.name} pilot`,
            description: `${PILOT_DAYS} days: ${tier.seats} seats and ${tier.credits.toLocaleString("en-US")} credits. ${tier.pitch}`,
          },
        },
      },
    ],
    metadata,
    payment_intent_data: { metadata, description: `KAIZORA ${tier.name} pilot` },
    success_url: `${baseUrl}/enterprise/pilot?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${baseUrl}/enterprise?pilot=${tier.key}#pilot`,
  });
  if (!session.url) throw new PilotError("Stripe didn't return a checkout page. Please try again.", 502);
  return { url: session.url };
}

export interface PilotResult {
  started: boolean;
  tier: PilotTier;
  ends_at: string;
}

/**
 * Switch on a paid pilot. Safe to call more than once for the same Checkout session: the first call claims it,
 * later ones report what it started. `forUser` (the buyer's return to the site) must be the session's buyer.
 */
export async function fulfillPilot(sessionId: string, forUser?: string): Promise<PilotResult | null> {
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  if (session.metadata?.kind !== PILOT_KIND) return null;
  const userId = session.metadata.user_id;
  const tier = pilotTier(session.metadata.tier);
  if (!userId || !tier) return null;
  if (forUser && forUser !== userId) throw new PilotError("This pilot was bought on another account.", 403);
  if (session.payment_status !== "paid") throw new PilotError("The payment hasn't gone through yet. Give it a minute and reload.", 409);
  if ((session.amount_total ?? 0) < tier.priceUsd * 100) throw new PilotError("The amount paid doesn't match the pilot.", 409);

  const started = new Date();
  const endsAt = pilotEndsAt(started).toISOString();
  const organizationName = session.metadata.organization_name?.trim() || null;
  const { data: claimed, error: claimError } = await supabaseAdmin
    .from("enterprise_pilots")
    .insert({
      user_id: userId,
      tier: tier.key,
      amount_cents: session.amount_total ?? tier.priceUsd * 100,
      credits: tier.credits,
      seats: tier.seats,
      organization_name: organizationName,
      stripe_session_id: session.id,
      stripe_payment_intent_id: typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id ?? null,
      started_at: started.toISOString(),
      ends_at: endsAt,
    })
    .select("id")
    .maybeSingle();
  if (claimError) {
    // Already switched on (the other path got there first): report it.
    if (claimError.code === "23505") {
      const { data: done } = await supabaseAdmin.from("enterprise_pilots").select("ends_at").eq("stripe_session_id", session.id).maybeSingle();
      return { started: false, tier, ends_at: done?.ends_at ?? endsAt };
    }
    throw new Error(`Could not record the pilot: ${claimError.message}`);
  }
  if (!claimed) return { started: false, tier, ends_at: endsAt };

  await ensureServerProfile(userId);
  const before = await accountOf(userId);
  const { error: accountError } = await supabaseAdmin.from("agency_accounts").upsert(
    {
      user_id: userId,
      tier: "enterprise",
      status: "active",
      organization_name: organizationName ?? before?.organization_name ?? null,
      seat_limit: tier.seats,
      pilot_tier: tier.key,
      pilot_started_at: started.toISOString(),
      pilot_ends_at: endsAt,
      // Enterprise is campaigns and content, not the marketplace: a new workspace starts private.
      ...(before ? {} : { vault_mode: true, auto_list_enabled: false }),
    },
    { onConflict: "user_id" },
  );
  if (accountError) throw new Error(`Could not switch the workspace on: ${accountError.message}`);

  await grantPilotCredits(userId, tier, endsAt, session.id);

  after(async () => {
    await createNotification({
      user_id: userId,
      type: "agency_access_granted",
      title: `Your ${tier.name} pilot is on`,
      body: `${PILOT_DAYS} days with ${tier.seats} seats and ${tier.credits.toLocaleString("en-US")} credits. Invite your team and start a campaign.`,
      link: "/agency",
    });
    const { data } = await supabaseAdmin.auth.admin.getUserById(userId);
    if (data?.user?.email) await sendAgencyAccessGrantedEmail({ to: data.user.email, organizationName });
  });
  return { started: true, tier, ends_at: endsAt };
}

/** The tier's credits, spendable until the pilot ends (the bonus bucket, which expires). */
async function grantPilotCredits(userId: string, tier: PilotTier, endsAt: string, sessionId: string): Promise<void> {
  const { data: existing } = await supabaseAdmin.from("user_credits").select(CREDIT_BUCKET_COLUMNS).eq("user_id", userId).maybeSingle();
  const buckets = getCreditBuckets(existing);
  const expiry = pilotCreditExpiry(endsAt, buckets.bonusCredits > 0 ? buckets.bonusExpiresAt : null);
  const update = buildCreditUpdate(buckets.subscriptionCredits, buckets.purchasedCredits, buckets.bonusCredits + tier.credits, expiry);
  const { error } = existing
    ? await supabaseAdmin.from("user_credits").update(update).eq("user_id", userId)
    : await supabaseAdmin.from("user_credits").insert({ user_id: userId, ...update, total_purchased: 0, total_spent: 0 });
  if (error) throw new Error(`Could not add the pilot's credits: ${error.message}`);
  await supabaseAdmin.from("credit_transactions").insert({
    user_id: userId,
    amount: tier.credits,
    type: "bonus",
    action: "enterprise_pilot",
    description: `${tier.name} pilot: credits for ${PILOT_DAYS} days`,
    stripe_session_id: sessionId,
  });
}

/** The buyer is signed up, so a profile normally exists; one created by a confirmation link may not (11-28). */
async function ensureServerProfile(userId: string): Promise<void> {
  const { data: existing } = await supabaseAdmin.from("profiles").select("id").eq("id", userId).maybeSingle();
  if (existing) return;
  const { data } = await supabaseAdmin.auth.admin.getUserById(userId);
  if (data?.user) await supabaseAdmin.from("profiles").upsert(profileFromUser(data.user), { onConflict: "id", ignoreDuplicates: true });
}
