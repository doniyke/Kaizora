// Picking and hiring a creator — what the brand and the creator can do with
// a quote, and what happens when the brand's payment lands.
//
//   ready         → brand hires and pays at once (the creator let their agent agree)
//   needs_creator → brand picks; the creator confirms within 48 hours; brand pays
//   over_budget   → brand can meet the creator's lowest price, then as above
//
// Every step is a guarded status change, so double clicks and retries are
// harmless.

import { getPlatformFeePercent } from "@/app/api/admin/platform-fee/route";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { productionOf } from "@/lib/campaigns/remixRules";
import {
  CREATOR_RESPONSE_HOURS,
  expandPlan,
  formatUsd,
  OPEN_QUOTE_STATUSES,
  type QuoteStatus,
} from "@/lib/campaigns/catalog";
import {
  listQuotes,
  loadBrand,
  loadCampaign,
  loadCreatorProfile,
  loadQuote,
  peopleById,
  transitionCampaign,
  type CampaignRow,
  type PaymentRow,
  type QuoteRow,
  type TranscriptEntry,
} from "@/lib/campaigns/data";
import {
  AGENT_LABELS,
  brandLink,
  creatorBriefsLink,
  creatorJobLink,
  logEvent,
  notify,
} from "@/lib/campaigns/events";
import { refundPayment, startCampaignPayment } from "@/lib/campaigns/payments";
import { creatorReceives, feeFor } from "@/lib/campaigns/pricing";
import { queueCampaignJob } from "@/lib/campaigns/queue";

export class CampaignActionError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "CampaignActionError";
  }
}

async function setQuote(
  quote: QuoteRow,
  from: QuoteStatus[],
  patch: Partial<QuoteRow>,
): Promise<QuoteRow | null> {
  const { data, error } = await supabaseAdmin
    .from("campaign_quotes")
    .update(patch)
    .eq("id", quote.id)
    .in("status", from)
    .select("*")
    .maybeSingle();
  if (error) throw new Error(`Could not update the quote: ${error.message}`);
  return (data as QuoteRow | null) ?? null;
}

function withEntry(quote: QuoteRow, entry: Omit<TranscriptEntry, "at">): TranscriptEntry[] {
  return [...(quote.transcript ?? []), { ...entry, at: new Date().toISOString() }];
}

async function creatorName(creatorId: string): Promise<string> {
  return (await peopleById([creatorId])).get(creatorId)?.display_name ?? "The creator";
}

/** When nobody is left to pick, autopilot looks for more; otherwise the brand decides. */
async function afterShortlistChanged(campaign: CampaignRow): Promise<void> {
  const quotes = await listQuotes(campaign.id);
  const open = quotes.some((quote) => OPEN_QUOTE_STATUSES.has(quote.status));
  if (open || !campaign.autopilot) return;
  const moved = await transitionCampaign(campaign.id, "choosing", { status: "matching", status_detail: null });
  if (moved) {
    await logEvent(campaign.id, {
      actor: "agent",
      actorLabel: AGENT_LABELS.autopilot,
      kind: "rematching",
      message: "Nobody left on the shortlist — looking for more creators.",
      visibleTo: "brand",
    });
    await queueCampaignJob({ kind: "campaign_match", ownerId: campaign.owner_id, campaignId: campaign.id, dedupeKey: campaign.id });
  }
}

// ── Brand ───────────────────────────────────────────────────────────────────

export type BrandQuoteAction = "hire" | "request" | "cancel_request" | "raise";

export async function brandQuoteAction(
  campaign: CampaignRow,
  quoteId: string,
  action: BrandQuoteAction,
  payerEmail: string | null,
): Promise<{ status: QuoteStatus; payment?: { clientSecret: string; paymentIntentId: string; totalCents: number } }> {
  const quote = await loadQuote(quoteId);
  if (!quote || quote.campaign_id !== campaign.id) throw new CampaignActionError("Quote not found.", 404);
  const brand = await loadBrand(campaign.owner_id, campaign.brand_id);
  const brandName = brand?.name ?? "The brand";

  switch (action) {
    case "hire": {
      const canHire =
        (quote.status === "ready" && campaign.status === "choosing") ||
        (quote.status === "confirmed" && campaign.status === "awaiting_payment" && campaign.quote_id === quote.id);
      if (!canHire) throw new CampaignActionError("This creator can't be hired from here.");
      const profile = await loadCreatorProfile(quote.creator_id);
      if (quote.status === "ready" && !profile?.open_to_briefs) {
        throw new CampaignActionError("This creator has stopped taking briefs. Pick someone else.");
      }
      const payment = await startCampaignPayment(campaign, quote, payerEmail);
      return { status: quote.status, payment };
    }

    case "request": {
      if (quote.status !== "needs_creator" || campaign.status !== "choosing") {
        throw new CampaignActionError("This creator can't be picked right now.");
      }
      const expires = new Date(Date.now() + CREATOR_RESPONSE_HOURS * 3_600_000).toISOString();
      const moved = await transitionCampaign(campaign.id, "choosing", {
        status: "awaiting_creator",
        quote_id: quote.id,
        status_detail: null,
      });
      if (!moved) throw new CampaignActionError("The campaign has moved on.", 409);
      const updated = await setQuote(quote, ["needs_creator"], {
        status: "requested",
        requested_at: new Date().toISOString(),
        expires_at: expires,
        transcript: withEntry(quote, { from: "brand", text: `${brandName} picked this quote.` }),
      });
      if (!updated) {
        await transitionCampaign(campaign.id, "awaiting_creator", { status: "choosing", quote_id: null });
        throw new CampaignActionError("This quote has changed. Refresh and try again.", 409);
      }
      const name = await creatorName(quote.creator_id);
      await logEvent(campaign.id, {
        actor: "brand",
        kind: "creator_requested",
        message: `Picked ${name} at ${formatUsd(quote.price_cents)}. They have ${CREATOR_RESPONSE_HOURS} hours to confirm.`,
      });
      await notify({
        userId: quote.creator_id,
        campaignId: campaign.id,
        title: `${brandName} picked you for ${campaign.name}`,
        body: `Your agent agreed ${formatUsd(quote.price_cents)}, so you'd receive ${formatUsd(creatorReceives(quote))} after KAIZORA's fee. Confirm within ${CREATOR_RESPONSE_HOURS} hours to take the job.`,
        link: creatorBriefsLink(),
        email: { subject: `${brandName} wants to hire you`, action: "See the brief" },
      });
      return { status: "requested" };
    }

    case "cancel_request": {
      if (quote.status !== "requested" || campaign.quote_id !== quote.id) {
        throw new CampaignActionError("There's no request to cancel.");
      }
      const updated = await setQuote(quote, ["requested"], { status: "needs_creator", requested_at: null, expires_at: null });
      if (!updated) throw new CampaignActionError("The creator already answered. Refresh to see what they said.", 409);
      await transitionCampaign(campaign.id, "awaiting_creator", { status: "choosing", quote_id: null });
      await logEvent(campaign.id, { actor: "brand", kind: "request_cancelled", message: "Cancelled the request.", visibleTo: "brand" });
      return { status: "needs_creator" };
    }

    case "raise": {
      if (quote.status !== "over_budget" || campaign.status !== "choosing") {
        throw new CampaignActionError("There's no counter to meet on this quote.");
      }
      const feePercent = Number((quote.price_breakdown as { fee_percent?: number })?.fee_percent ?? (await getPlatformFeePercent()));
      const price = quote.floor_cents;
      const fee = feeFor(price, feePercent);
      const profile = await loadCreatorProfile(quote.creator_id);
      if (!profile?.open_to_briefs) throw new CampaignActionError("This creator has stopped taking briefs.");
      const instant = profile.agent_can_accept;
      const entry = withEntry(quote, { from: "brand", text: `${brandName} met the price of ${formatUsd(price)}.`, amount_cents: price });

      if (instant) {
        const updated = await setQuote(quote, ["over_budget"], {
          status: "ready",
          price_cents: price,
          fee_cents: fee,
          total_cents: price,
          transcript: withEntry({ ...quote, transcript: entry }, {
            from: "creator_agent",
            text: `Agreed at ${formatUsd(price)}.`,
            amount_cents: price,
          }),
        });
        if (!updated) throw new CampaignActionError("This quote has changed. Refresh and try again.", 409);
        await supabaseAdmin
          .from("campaigns")
          .update({ budget_cents: Math.max(campaign.budget_cents, price) })
          .eq("id", campaign.id);
        await logEvent(campaign.id, {
          actor: "brand",
          kind: "budget_raised",
          message: `Met ${await creatorName(quote.creator_id)}'s price of ${formatUsd(price)}. Hire them to start.`,
          visibleTo: "brand",
        });
        return { status: "ready" };
      }

      const moved = await transitionCampaign(campaign.id, "choosing", {
        status: "awaiting_creator",
        quote_id: quote.id,
        budget_cents: Math.max(campaign.budget_cents, price),
      });
      if (!moved) throw new CampaignActionError("The campaign has moved on.", 409);
      const updated = await setQuote(quote, ["over_budget"], {
        status: "requested",
        price_cents: price,
        fee_cents: fee,
        total_cents: price,
        requested_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + CREATOR_RESPONSE_HOURS * 3_600_000).toISOString(),
        transcript: entry,
      });
      if (!updated) {
        await transitionCampaign(campaign.id, "awaiting_creator", { status: "choosing", quote_id: null });
        throw new CampaignActionError("This quote has changed. Refresh and try again.", 409);
      }
      await logEvent(campaign.id, {
        actor: "brand",
        kind: "budget_raised",
        message: `Offered ${await creatorName(quote.creator_id)} ${formatUsd(price)}. Waiting for them to confirm.`,
      });
      await notify({
        userId: quote.creator_id,
        campaignId: campaign.id,
        title: `${brandName} met your price for ${campaign.name}`,
        body: `They'll pay ${formatUsd(price)}, so you'd receive ${formatUsd(price - fee)} after KAIZORA's fee. Confirm within ${CREATOR_RESPONSE_HOURS} hours to take the job.`,
        link: creatorBriefsLink(),
        email: { subject: `${brandName} met your price`, action: "See the brief" },
      });
      return { status: "requested" };
    }
  }
}

// ── Creator ─────────────────────────────────────────────────────────────────

export type CreatorQuoteAction = "confirm" | "decline";

export async function creatorQuoteAction(
  creatorId: string,
  quoteId: string,
  action: CreatorQuoteAction,
  reason: string | null,
): Promise<{ status: QuoteStatus }> {
  const quote = await loadQuote(quoteId);
  if (!quote || quote.creator_id !== creatorId) throw new CampaignActionError("Quote not found.", 404);
  const campaign = await loadCampaign(quote.campaign_id);
  if (!campaign) throw new CampaignActionError("Campaign not found.", 404);
  const name = await creatorName(creatorId);

  if (action === "confirm") {
    if (quote.status !== "requested" || campaign.status !== "awaiting_creator" || campaign.quote_id !== quote.id) {
      throw new CampaignActionError("There's nothing to confirm on this quote.");
    }
    const updated = await setQuote(quote, ["requested"], {
      status: "confirmed",
      responded_at: new Date().toISOString(),
      transcript: withEntry(quote, { from: "creator", text: `${name} confirmed.` }),
    });
    if (!updated) throw new CampaignActionError("This quote has changed. Refresh and try again.", 409);
    await transitionCampaign(campaign.id, "awaiting_creator", { status: "awaiting_payment" });
    await logEvent(campaign.id, { actor: "creator", actorLabel: name, kind: "creator_confirmed", message: `${name} confirmed. Pay to start production.` });
    await notify({
      userId: campaign.owner_id,
      campaignId: campaign.id,
      title: `${name} confirmed ${campaign.name}`,
      body: `Pay ${formatUsd(quote.total_cents)} to start production. Nothing reaches ${name} until you approve their work: each piece is paid when you approve it.`,
      link: brandLink(campaign.id),
      email: { subject: `${name} is ready to start`, action: "Pay and start" },
    });
    return { status: "confirmed" };
  }

  const declinable: QuoteStatus[] = ["ready", "needs_creator", "over_budget", "requested", "confirmed"];
  if (!declinable.includes(quote.status)) throw new CampaignActionError("This quote can't be declined now.");
  const cleanReason = reason?.trim().slice(0, 300) || null;
  const updated = await setQuote(quote, declinable, {
    status: "declined",
    responded_at: new Date().toISOString(),
    transcript: withEntry(quote, { from: "creator", text: cleanReason ? `${name} declined: ${cleanReason}` : `${name} declined.` }),
  });
  if (!updated) throw new CampaignActionError("This quote has changed. Refresh and try again.", 409);

  let current: CampaignRow | null = campaign;
  if (campaign.quote_id === quote.id && ["awaiting_creator", "awaiting_payment"].includes(campaign.status)) {
    current = await transitionCampaign(campaign.id, ["awaiting_creator", "awaiting_payment"], { status: "choosing", quote_id: null });
  }
  await logEvent(campaign.id, {
    actor: "creator",
    actorLabel: name,
    kind: "creator_declined",
    message: cleanReason ? `${name} declined: ${cleanReason}` : `${name} declined.`,
    visibleTo: "brand",
  });
  await notify({
    userId: campaign.owner_id,
    campaignId: campaign.id,
    title: `${name} declined ${campaign.name}`,
    body: "Pick another creator from the shortlist, or find more.",
    link: brandLink(campaign.id),
    email: quote.status === "requested" || quote.status === "confirmed"
      ? { subject: `${name} can't take ${campaign.name}`, action: "Pick another creator" }
      : undefined,
  });
  if (current?.status === "choosing") await afterShortlistChanged(current);
  return { status: "declined" };
}

/** A creator steps back after being hired, before delivering anything: the brand gets a full refund. */
export async function withdrawFromJob(creatorId: string, campaign: CampaignRow, reason: string | null): Promise<void> {
  if (campaign.creator_id !== creatorId || campaign.status !== "in_production") {
    throw new CampaignActionError("You can only withdraw from a job in production.");
  }
  const { count } = await supabaseAdmin
    .from("campaign_submissions")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", campaign.id);
  if ((count ?? 0) > 0) {
    throw new CampaignActionError("You've already delivered work on this job. Message the brand or KAIZORA support instead.");
  }

  const moved = await transitionCampaign(campaign.id, "in_production", {
    status: "choosing",
    creator_id: null,
    quote_id: null,
    hired_at: null,
  });
  if (!moved) throw new CampaignActionError("The job has moved on.", 409);

  const { data: payment } = await supabaseAdmin
    .from("campaign_payments")
    .select("*")
    .eq("campaign_id", campaign.id)
    .eq("status", "paid")
    .maybeSingle();
  if (payment) await refundPayment(payment as PaymentRow, "The creator withdrew before delivering.");

  if (campaign.quote_id) {
    await supabaseAdmin.from("campaign_quotes").update({ status: "withdrawn" }).eq("id", campaign.quote_id);
  }
  await supabaseAdmin.from("campaign_deliverables").delete().eq("campaign_id", campaign.id);

  const name = await creatorName(creatorId);
  const cleanReason = reason?.trim().slice(0, 300) || null;
  await logEvent(campaign.id, {
    actor: "creator",
    actorLabel: name,
    kind: "creator_withdrew",
    message: `${name} withdrew${cleanReason ? `: ${cleanReason}` : ""}. The payment was refunded in full.`,
  });
  await notify({
    userId: campaign.owner_id,
    campaignId: campaign.id,
    title: `${name} withdrew from ${campaign.name}`,
    body: "Your payment has been refunded in full. Pick another creator from the shortlist, or find more.",
    link: brandLink(campaign.id),
    email: { subject: `${name} withdrew from ${campaign.name}`, action: "Pick another creator" },
  });
  await afterShortlistChanged(moved);
}

// ── After payment ───────────────────────────────────────────────────────────

/** The brand's payment landed: hire the creator and set up the production board. */
export async function hireCreator(payment: PaymentRow): Promise<boolean> {
  const [campaign, quote] = await Promise.all([loadCampaign(payment.campaign_id), loadQuote(payment.quote_id)]);
  if (!campaign || !quote) return false;
  if (!["ready", "confirmed"].includes(quote.status)) return false;

  const moved = await transitionCampaign(campaign.id, ["choosing", "awaiting_creator", "awaiting_payment"], {
    status: "in_production",
    creator_id: quote.creator_id,
    quote_id: quote.id,
    hired_at: new Date().toISOString(),
    status_detail: null,
  });
  if (!moved) return false;

  await setQuote(quote, ["ready", "confirmed"], {
    status: "hired",
    transcript: withEntry(quote, { from: "brand", text: `Paid ${formatUsd(payment.total_cents)}. Production can start.` }),
  });
  await supabaseAdmin
    .from("campaign_quotes")
    .update({ status: "not_chosen" })
    .eq("campaign_id", campaign.id)
    .neq("id", quote.id)
    .in("status", ["ready", "needs_creator", "over_budget", "requested", "confirmed", "negotiating"]);

  await createDeliverables(moved);

  const name = await creatorName(quote.creator_id);
  const brand = await loadBrand(campaign.owner_id, campaign.brand_id);
  await logEvent(campaign.id, {
    actor: "brand",
    kind: "hired",
    message: `Hired ${name} for ${formatUsd(quote.price_cents)}. KAIZORA holds the payment; each piece is paid to the creator when you approve it.`,
  });
  await notify({
    userId: quote.creator_id,
    campaignId: campaign.id,
    title: `You're hired: ${campaign.name}`,
    body: `${brand?.name ?? "The brand"} paid ${formatUsd(quote.price_cents)}, held by KAIZORA. You'll receive ${formatUsd(creatorReceives(quote))} after KAIZORA's fee, paid piece by piece as the brand approves each one. The brief and deliverables are ready.`,
    link: creatorJobLink(campaign.id),
    email: { subject: `You're hired for ${campaign.name}`, action: "Open the job" },
  });
  return true;
}

export async function createDeliverables(campaign: CampaignRow): Promise<void> {
  const { count } = await supabaseAdmin
    .from("campaign_deliverables")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", campaign.id);
  if ((count ?? 0) > 0) return;

  const notes = new Map((campaign.brief?.deliverables ?? []).map((piece) => [piece.title, piece.notes]));
  const rows = expandPlan(campaign.deliverable_plan).map((piece, index) => ({
    campaign_id: campaign.id,
    position: index + 1,
    title: piece.title,
    format: piece.format.key,
    modality: piece.format.modality,
    platform: piece.format.platform,
    aspect: piece.format.aspect,
    min_seconds: piece.format.minSeconds,
    max_seconds: piece.format.maxSeconds,
    notes: notes.get(piece.title) || null,
  }));
  const { error } = await supabaseAdmin.from("campaign_deliverables").insert(rows);
  if (error && error.code !== "23505") throw new Error(`Could not set up the deliverables: ${error.message}`);
}

/** Requests the creator didn't answer in time free the campaign for another pick. */
export async function expireRequests(): Promise<number> {
  const { data } = await supabaseAdmin
    .from("campaign_quotes")
    .select("*")
    .eq("status", "requested")
    .lt("expires_at", new Date().toISOString())
    .limit(50);
  let expired = 0;
  for (const quote of (data ?? []) as QuoteRow[]) {
    const updated = await setQuote(quote, ["requested"], { status: "expired" });
    if (!updated) continue;
    expired += 1;
    const campaign = await transitionCampaign(quote.campaign_id, "awaiting_creator", { status: "choosing", quote_id: null });
    const name = await creatorName(quote.creator_id);
    await logEvent(quote.campaign_id, {
      actor: "system",
      kind: "request_expired",
      message: `${name} didn't answer within ${CREATOR_RESPONSE_HOURS} hours. Pick someone else.`,
      visibleTo: "brand",
    });
    if (campaign) {
      await notify({
        userId: campaign.owner_id,
        campaignId: campaign.id,
        title: `${name} didn't answer in time`,
        body: `Pick another creator for ${campaign.name}.`,
        link: brandLink(campaign.id),
        email: { subject: `Pick another creator for ${campaign.name}`, action: "See the shortlist" },
      });
      await afterShortlistChanged(campaign);
    }
  }
  return expired;
}

/** The brand calls it off. Before production nothing is charged; in production only before any delivery. */
export async function cancelCampaign(campaign: CampaignRow): Promise<void> {
  const before = ["drafting_brief", "brief_review", "matching", "choosing", "awaiting_creator", "awaiting_payment"] as const;
  if ((before as readonly string[]).includes(campaign.status)) {
    const moved = await transitionCampaign(campaign.id, [...before], {
      status: "cancelled",
      cancelled_at: new Date().toISOString(),
    });
    if (!moved) throw new CampaignActionError("The campaign has moved on.", 409);
  } else if (campaign.status === "in_production") {
    const { count } = await supabaseAdmin
      .from("campaign_submissions")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", campaign.id);
    // With no creator there is nobody else's work in it: the brand can stop whenever it likes.
    if ((count ?? 0) > 0 && productionOf(campaign) === "creator") {
      throw new CampaignActionError("The creator has already delivered work. Contact KAIZORA support to cancel.");
    }
    const moved = await transitionCampaign(campaign.id, "in_production", {
      status: "cancelled",
      cancelled_at: new Date().toISOString(),
    });
    if (!moved) throw new CampaignActionError("The campaign has moved on.", 409);
    const { data: payment } = await supabaseAdmin
      .from("campaign_payments")
      .select("*")
      .eq("campaign_id", campaign.id)
      .eq("status", "paid")
      .maybeSingle();
    if (payment) await refundPayment(payment as PaymentRow, "The brand cancelled before anything was delivered.");
    if (campaign.creator_id) {
      await notify({
        userId: campaign.creator_id,
        campaignId: campaign.id,
        title: `${campaign.name} was cancelled`,
        body: "The brand cancelled before anything was delivered.",
        link: creatorJobLink(campaign.id),
        email: { subject: `${campaign.name} was cancelled`, action: "Open the job" },
      });
    }
  } else {
    throw new CampaignActionError("A delivered campaign can't be cancelled.");
  }

  await supabaseAdmin
    .from("campaign_quotes")
    .update({ status: "cancelled" })
    .eq("campaign_id", campaign.id)
    .in("status", ["negotiating", "ready", "needs_creator", "over_budget", "requested", "confirmed", "hired"]);
  await supabaseAdmin.from("campaign_posts").update({ status: "cancelled" }).eq("campaign_id", campaign.id).eq("status", "scheduled");
  await logEvent(campaign.id, { actor: "brand", kind: "cancelled", message: "Cancelled the campaign." });
}
