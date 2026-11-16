// Cancelling a campaign once a creator is hired, fair to both sides (Charles 2026-11-16; on the
// pattern of Fiverr's Resolution Center). The rules are in cancellationRules.ts; this file asks,
// answers, decides and moves the money:
//   1. requestCancellation   — either side asks, with a reason; the split is proposed.
//   2. respondToCancellation — the other side accepts (the money moves), offers a different split,
//      or declines: the campaign goes on (Charles 2026-11-16: "Want me to switch it to Fiverr's
//      way? Yes").
//   3. escalateCancellation  — after a decline, the side that asked may ask KAIZORA to decide.
//   4. sweepCancellations    — no answer in time accepts it.
//   5. resolveDispute        — the superadmin sets the creator's share; the money moves.
//   6. autoApproveDeliveries — a delivery nobody reviews is approved after the review days.
// The money: part refunded to the brand (refundPart) and part paid to the creator (releasePayout),
// both from the payment KAIZORA holds; KAIZORA's fee is kept on the creator's part only. Approved
// pieces are already paid (payApprovedPieces), so the creator never gets less than those.

import { supabaseAdmin } from "@/lib/supabaseServer";
import { formatUsd } from "@/lib/campaigns/catalog";
import { listDeliverables, loadCampaign, transitionCampaign, type CampaignRow, type PaymentRow } from "@/lib/campaigns/data";
import { brandLink, creatorJobLink, logEvent, notify } from "@/lib/campaigns/events";
import { CampaignActionError } from "@/lib/campaigns/hiring";
import { piecePayoutsTotal, refundPart, releasePayout } from "@/lib/campaigns/payments";
import { paidShareBps } from "@/lib/campaigns/piecePayRules";
import { creatorReceives } from "@/lib/campaigns/pricing";
import { reviewSubmission } from "@/lib/campaigns/deliveries";
import { productionOf } from "@/lib/campaigns/remixRules";
import {
  CANCELLATION_SETTING_KEYS,
  CANCELLATION_SETTING_RANGES,
  cancellationSettingsFrom,
  dueForAutoApproval,
  proposedCreatorShare,
  respondByFrom,
  shareSentence,
  splitPayment,
  type CancellationSettings,
  type ShareBasis,
} from "@/lib/campaigns/cancellationRules";

const TABLE = "campaign_cancellations";
type Side = "brand" | "creator";

export type CancellationRow = {
  id: string;
  campaign_id: string;
  requested_by: Side;
  requester_id: string;
  reason: string;
  creator_share_bps: number;
  basis: ShareBasis;
  status: "open" | "accepted" | "auto_accepted" | "declined" | "disputed" | "resolved" | "withdrawn";
  respond_by: string;
  response_note: string | null;
  responded_at: string | null;
  /** Why the side that asked took a declined request to KAIZORA. */
  escalation_note?: string | null;
  resolved_share_bps: number | null;
  resolved_by: string | null;
  resolution_note: string | null;
  refund_cents: number | null;
  payout_cents: number | null;
  kaizora_cents: number | null;
  executed_at: string | null;
  created_at: string;
};

// ── Settings ─────────────────────────────────────────────────────────────────

export async function loadCancellationSettings(): Promise<CancellationSettings> {
  const keys = Object.values(CANCELLATION_SETTING_KEYS);
  const { data } = await supabaseAdmin.from("platform_settings").select("key, value_number").in("key", keys);
  const byKey = new Map((data ?? []).map((row) => [row.key as string, row.value_number]));
  const stored = Object.fromEntries(
    (Object.entries(CANCELLATION_SETTING_KEYS) as Array<[keyof CancellationSettings, string]>).map(([name, key]) => [name, byKey.get(key)]),
  );
  return cancellationSettingsFrom(stored);
}

export async function saveCancellationSettings(raw: Partial<Record<keyof CancellationSettings, unknown>>): Promise<CancellationSettings> {
  const next = cancellationSettingsFrom({ ...(await loadCancellationSettings()), ...raw });
  const rows = (Object.keys(CANCELLATION_SETTING_KEYS) as Array<keyof CancellationSettings>).map((name) => ({
    key: CANCELLATION_SETTING_KEYS[name],
    value_number: next[name],
    updated_at: new Date().toISOString(),
  }));
  const { error } = await supabaseAdmin.from("platform_settings").upsert(rows, { onConflict: "key" });
  if (error) throw new Error(error.message);
  return next;
}

export { CANCELLATION_SETTING_RANGES };

// ── Reading ──────────────────────────────────────────────────────────────────

async function paidPayment(campaignId: string): Promise<PaymentRow | null> {
  const { data } = await supabaseAdmin.from("campaign_payments").select("*").eq("campaign_id", campaignId).eq("status", "paid").maybeSingle();
  return (data as PaymentRow | null) ?? null;
}

/** The request waiting for an answer or a decision, if any. */
export async function openCancellation(campaignId: string): Promise<CancellationRow | null> {
  const { data, error } = await supabaseAdmin.from(TABLE).select("*").eq("campaign_id", campaignId).in("status", ["open", "disputed"]).maybeSingle();
  if (error) return null; // the migration hasn't run yet: no requests.
  return (data as CancellationRow | null) ?? null;
}

/** A hired creator on a paid campaign in production: the only case that needs a request. */
function needsRequest(campaign: CampaignRow): boolean {
  return campaign.status === "in_production" && productionOf(campaign) === "creator" && Boolean(campaign.creator_id);
}

export type CancellationPreview = {
  shareBps: number;
  basis: ShareBasis;
  payoutCents: number;
  refundCents: number;
  sentence: string;
  /** False when it happens at once (nothing to split): no request, no wait. */
  needsAnswer: boolean;
};

/** What a request from this side would propose now, or null when there's nothing to split. */
export async function cancellationPreview(campaign: CampaignRow, by: Side, settings?: CancellationSettings): Promise<CancellationPreview | null> {
  if (!needsRequest(campaign)) return null;
  const payment = await paidPayment(campaign.id);
  if (!payment) return null;
  const rules = settings ?? (await loadCancellationSettings());
  const deliverables = await listDeliverables(campaign.id);
  const { shareBps, basis } = proposedCreatorShare({ by, deliverables, hiredAt: campaign.hired_at, dueDate: campaign.due_date, now: Date.now(), settings: rules });
  const split = splitPayment(payment, shareBps);
  const delivered = basis.approved + basis.inProgress > 0;
  return {
    shareBps,
    basis,
    payoutCents: split.payoutCents,
    refundCents: split.refundCents,
    sentence: shareSentence(basis, { payout: formatUsd(split.payoutCents), refund: formatUsd(split.refundCents), payoutCents: split.payoutCents }),
    // Nothing to split (a full refund the rules already give): the brand cancels at once, and a
    // creator with nothing delivered withdraws at once (hiring.ts). After the grace period the
    // creator may have started, so a brand's request waits for their answer even at a 0% kill fee
    // (like Fiverr: the seller accepts or disputes; no answer accepts it).
    needsAnswer: shareBps > 0 || basis.rule === "kill_fee" || (by === "creator" && delivered),
  };
}

/** Approved pieces are paid for good: the least a cancellation can give the creator (cents, and as a share). */
async function piecesFloor(payment: PaymentRow): Promise<{ cents: number; bps: number }> {
  const cents = await piecePayoutsTotal(payment.id);
  return { cents, bps: paidShareBps(cents, creatorReceives(payment)) };
}

/** The request the other side declined, while the side that asked can still take it to KAIZORA. */
async function declinedCancellation(campaignId: string): Promise<CancellationRow | null> {
  const { data } = await supabaseAdmin
    .from(TABLE)
    .select("*")
    .eq("campaign_id", campaignId)
    .eq("status", "declined")
    .gt("respond_by", new Date().toISOString())
    .order("responded_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as CancellationRow | null) ?? null;
}

/** What each side sees: the request waiting (and what it means for them), or what asking now would propose. */
export async function cancellationView(campaign: CampaignRow, viewer: Side) {
  const [open, declined, settings, payment] = await Promise.all([
    openCancellation(campaign.id),
    declinedCancellation(campaign.id),
    loadCancellationSettings(),
    paidPayment(campaign.id),
  ]);
  const floor = payment ? await piecesFloor(payment) : { cents: 0, bps: 0 };
  const { data: lastRows } = await supabaseAdmin
    .from(TABLE)
    .select("requested_by, status, refund_cents, payout_cents, executed_at, resolution_note")
    .eq("campaign_id", campaign.id)
    .not("executed_at", "is", null)
    .order("executed_at", { ascending: false })
    .limit(1);
  const describe = (row: CancellationRow) => {
    const split = payment ? splitPayment(payment, Math.max(row.creator_share_bps, floor.bps)) : { payoutCents: 0, refundCents: 0 };
    return {
      id: row.id,
      requested_by: row.requested_by,
      mine: row.requested_by === viewer,
      reason: row.reason,
      status: row.status,
      respond_by: row.respond_by,
      response_note: row.response_note,
      escalation_note: row.escalation_note ?? null,
      creator_share_bps: row.creator_share_bps,
      payout_cents: split.payoutCents,
      refund_cents: split.refundCents,
      sentence: shareSentence(row.basis, { payout: formatUsd(split.payoutCents), refund: formatUsd(split.refundCents), payoutCents: split.payoutCents }),
    };
  };
  return {
    open: open ? describe(open) : null,
    /** Declined: the campaign goes on, and the side that asked can take it to KAIZORA until respond_by. */
    declined: !open && declined ? describe(declined) : null,
    preview: open ? null : await cancellationPreview(campaign, viewer, settings).catch(() => null),
    /** For a counter-offer: the most the creator can get (the whole creator share). */
    total_cents: payment?.total_cents ?? null,
    fee_cents: payment?.fee_cents ?? null,
    /** For a counter-offer: the least, the approved pieces already paid. */
    paid_pieces_cents: floor.cents,
    response_hours: settings.responseHours,
    done: (lastRows ?? [])[0] ?? null,
  };
}

// ── Asking and answering ─────────────────────────────────────────────────────

const other = (side: Side): Side => (side === "brand" ? "creator" : "brand");
const linkFor = (campaign: CampaignRow, side: Side) => (side === "brand" ? brandLink(campaign.id) : creatorJobLink(campaign.id));
const userFor = (campaign: CampaignRow, side: Side) => (side === "brand" ? campaign.owner_id : campaign.creator_id!);

export async function requestCancellation(campaign: CampaignRow, by: Side, userId: string, reason: string): Promise<CancellationRow> {
  if (!needsRequest(campaign)) throw new CampaignActionError("This campaign can't be cancelled with a request.");
  const why = reason.trim().slice(0, 1000);
  if (!why) throw new CampaignActionError("Say why you want to cancel.");
  if (await openCancellation(campaign.id)) throw new CampaignActionError("A cancellation request is already open on this campaign.", 409);
  const settings = await loadCancellationSettings();
  const preview = await cancellationPreview(campaign, by, settings);
  if (!preview) throw new CampaignActionError("There's no payment to split on this campaign.");

  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .insert({
      campaign_id: campaign.id,
      requested_by: by,
      requester_id: userId,
      reason: why,
      creator_share_bps: preview.shareBps,
      basis: preview.basis,
      respond_by: respondByFrom(Date.now(), settings),
    })
    .select("*")
    .single();
  if (error) {
    if (error.code === "23505") throw new CampaignActionError("A cancellation request is already open on this campaign.", 409);
    throw new Error(`Could not save the request: ${error.message}`);
  }
  const row = data as CancellationRow;
  await logEvent(campaign.id, {
    actor: by,
    kind: "cancellation_requested",
    message: `Asked to cancel: “${why}”. Proposed: ${preview.sentence}`,
    data: { cancellation_id: row.id },
  });
  await notify({
    userId: userFor(campaign, other(by)),
    campaignId: campaign.id,
    title: `${by === "brand" ? "The brand" : "The creator"} asked to cancel ${campaign.name}`,
    body: `${why}\n\n${preview.sentence}\n\nAccept, offer a different split, or decline (the campaign goes on) within ${settings.responseHours} hours; with no answer it's accepted.`,
    link: linkFor(campaign, other(by)),
    email: { subject: `Cancellation request: ${campaign.name}`, action: "Answer the request" },
  });
  return row;
}

export async function respondToCancellation(
  campaign: CampaignRow,
  id: string,
  by: Side,
  action: "accept" | "decline" | "counter",
  note: string | null,
  /** A counter-offer: the creator's share of the price, in basis points. */
  counterShareBps?: number | null,
): Promise<void> {
  const row = await openCancellation(campaign.id);
  if (!row || row.id !== id || row.status !== "open") throw new CampaignActionError("This request isn't waiting for an answer.", 409);
  if (row.requested_by === by) throw new CampaignActionError("The other side answers this request.", 403);
  if (action === "accept") {
    await executeCancellation(campaign, row, row.creator_share_bps, "accepted", { response_note: note?.trim().slice(0, 1000) || null });
    return;
  }
  if (action === "counter") {
    await counterCancellation(campaign, row, by, counterShareBps, note);
    return;
  }
  // Declined (Fiverr's way): the campaign goes on. The side that asked can take it to KAIZORA for as
  // long as the answer time, or ask again later.
  if (Date.now() > Date.parse(row.respond_by)) throw new CampaignActionError("The time to answer has passed, so the request stands.", 409);
  const why = note?.trim().slice(0, 1000) || null;
  const settings = await loadCancellationSettings();
  const now = new Date().toISOString();
  const { data: moved } = await supabaseAdmin
    .from(TABLE)
    .update({ status: "declined", response_note: why, responded_at: now, respond_by: respondByFrom(Date.now(), settings), updated_at: now })
    .eq("id", row.id)
    .eq("status", "open")
    .select("respond_by")
    .maybeSingle();
  if (!moved) throw new CampaignActionError("This request has moved on.", 409);
  await logEvent(campaign.id, {
    actor: by,
    kind: "cancellation_declined",
    message: `Declined the cancellation${why ? `: “${why}”` : ""}. The campaign goes on.`,
    data: { cancellation_id: row.id },
  });
  await notify({
    userId: userFor(campaign, row.requested_by),
    campaignId: campaign.id,
    title: `${by === "brand" ? "The brand" : "The creator"} declined to cancel ${campaign.name}`,
    body: `${why ? `${why}\n\n` : ""}The campaign goes on. If you can't agree, ask KAIZORA to decide within ${settings.responseHours} hours, or ask again later.`,
    link: linkFor(campaign, row.requested_by),
    email: { subject: `Cancellation declined: ${campaign.name}`, action: "Open the campaign" },
  });
}

/** After a decline, the side that asked takes it to KAIZORA: the payment stays held until it decides. */
export async function escalateCancellation(campaign: CampaignRow, id: string, by: Side, note: string | null): Promise<void> {
  const row = await declinedCancellation(campaign.id);
  if (!row || row.id !== id) throw new CampaignActionError("This request can't go to KAIZORA now.", 409);
  if (row.requested_by !== by) throw new CampaignActionError("The side that asked takes it to KAIZORA.", 403);
  if (await openCancellation(campaign.id)) throw new CampaignActionError("Another cancellation request is open on this campaign.", 409);
  const why = note?.trim().slice(0, 1000);
  if (!why) throw new CampaignActionError("Say why: KAIZORA reads both sides.");
  const now = new Date().toISOString();
  const { data: moved, error } = await supabaseAdmin
    .from(TABLE)
    .update({ status: "disputed", escalation_note: why, updated_at: now })
    .eq("id", row.id)
    .eq("status", "declined")
    .select("id")
    .maybeSingle();
  if (error?.code === "23505") throw new CampaignActionError("Another cancellation request is open on this campaign.", 409);
  if (!moved) throw new CampaignActionError("This request has moved on.", 409);
  await logEvent(campaign.id, {
    actor: by,
    kind: "cancellation_disputed",
    message: `Asked KAIZORA to decide the cancellation: “${why}”. The payment stays held until then.`,
    data: { cancellation_id: row.id },
  });
  await notify({
    userId: userFor(campaign, other(by)),
    campaignId: campaign.id,
    title: `KAIZORA will decide the cancellation of ${campaign.name}`,
    body: `${why}\n\nKAIZORA will look at both sides and decide. The payment stays held until then.`,
    link: linkFor(campaign, other(by)),
    email: { subject: `Cancellation disputed: ${campaign.name}`, action: "Open the campaign" },
  });
  await notifySuperadmins(campaign, `Cancellation disputed: ${campaign.name}`);
}

/**
 * A different split from the side that was asked (Fiverr's partial refund offer): it becomes the open
 * request, and the side that asked first now accepts it, counters again, or disputes it.
 */
async function counterCancellation(campaign: CampaignRow, row: CancellationRow, by: Side, shareBps: number | null | undefined, note: string | null) {
  if (Date.now() > Date.parse(row.respond_by)) throw new CampaignActionError("The time to answer has passed, so the request stands.", 409);
  const share = Number(shareBps);
  if (!Number.isFinite(share) || share < 0 || share > 10000) throw new CampaignActionError("Say how much the creator should get.");
  const bps = Math.round(share);
  if (bps === row.creator_share_bps) throw new CampaignActionError("That's the same split: accept it instead.");
  const why = note?.trim().slice(0, 1000) || "Counter-offer.";
  const payment = await paidPayment(campaign.id);
  if (!payment) throw new CampaignActionError("There's no payment to split on this campaign.");
  const floor = await piecesFloor(payment);
  if (bps < floor.bps) throw new CampaignActionError(`Approved pieces are already paid (${formatUsd(floor.cents)}): the creator gets at least that.`);
  const settings = await loadCancellationSettings();
  const now = new Date().toISOString();
  const { data: closed } = await supabaseAdmin
    .from(TABLE)
    .update({ status: "withdrawn", response_note: why, responded_at: now, resolution_note: "Countered.", updated_at: now })
    .eq("id", row.id)
    .eq("status", "open")
    .select("id")
    .maybeSingle();
  if (!closed) throw new CampaignActionError("This request has moved on.", 409);
  const basis: ShareBasis = { ...row.basis, rule: "counter" };
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .insert({ campaign_id: campaign.id, requested_by: by, requester_id: userFor(campaign, by), reason: why, creator_share_bps: bps, basis, respond_by: respondByFrom(Date.now(), settings) })
    .select("id")
    .single();
  if (error || !data) throw new Error(`Could not save the counter-offer: ${error?.message}`);
  const split = splitPayment(payment, bps);
  const sentence = shareSentence(basis, { payout: formatUsd(split.payoutCents), refund: formatUsd(split.refundCents), payoutCents: split.payoutCents });
  await logEvent(campaign.id, { actor: by, kind: "cancellation_countered", message: `Countered: “${why}”. ${sentence}`, data: { cancellation_id: data.id } });
  await notify({
    userId: userFor(campaign, row.requested_by),
    campaignId: campaign.id,
    title: `Counter-offer on cancelling ${campaign.name}`,
    body: `${why}\n\n${sentence}\n\nAccept, counter or decline within ${settings.responseHours} hours; with no answer it's accepted.`,
    link: linkFor(campaign, row.requested_by),
    email: { subject: `Counter-offer: ${campaign.name}`, action: "Answer the offer" },
  });
}

export async function withdrawCancellation(campaign: CampaignRow, id: string, by: Side): Promise<void> {
  const row = await openCancellation(campaign.id);
  if (!row || row.id !== id || row.status !== "open") throw new CampaignActionError("This request can't be withdrawn now.", 409);
  if (row.requested_by !== by) throw new CampaignActionError("Only the side that asked can withdraw it.", 403);
  await supabaseAdmin.from(TABLE).update({ status: "withdrawn", updated_at: new Date().toISOString() }).eq("id", row.id).eq("status", "open");
  await logEvent(campaign.id, { actor: by, kind: "cancellation_withdrawn", message: "Withdrew the cancellation request. The campaign goes on." });
  await notify({
    userId: userFor(campaign, other(by)),
    campaignId: campaign.id,
    title: `The cancellation request for ${campaign.name} was withdrawn`,
    body: "The campaign goes on as agreed.",
    link: linkFor(campaign, other(by)),
  });
}

async function notifySuperadmins(campaign: CampaignRow, title: string) {
  const { data } = await supabaseAdmin.from("profiles").select("id").eq("role", "superadmin").limit(5);
  for (const admin of data ?? []) {
    await notify({ userId: admin.id as string, campaignId: campaign.id, title, body: "Decide it in Superadmin → Campaign disputes.", link: "/superadmin/campaign-disputes" });
  }
}

// ── Deciding and moving the money ────────────────────────────────────────────

/**
 * Ends the campaign with the creator's share: part refunded to the brand, part paid to the creator.
 * Only one caller moves a request (the row is claimed first).
 */
async function executeCancellation(
  campaign: CampaignRow,
  row: CancellationRow,
  shareBps: number,
  status: "accepted" | "auto_accepted" | "resolved",
  extra: Partial<Pick<CancellationRow, "response_note" | "resolved_share_bps" | "resolved_by" | "resolution_note">> = {},
): Promise<void> {
  const now = new Date().toISOString();
  const { data: claimed } = await supabaseAdmin
    .from(TABLE)
    .update({ status, responded_at: row.responded_at ?? now, updated_at: now, ...extra })
    .eq("id", row.id)
    .in("status", ["open", "disputed"])
    .select("id")
    .maybeSingle();
  if (!claimed) throw new CampaignActionError("This request has moved on.", 409);

  const moved = await transitionCampaign(campaign.id, "in_production", { status: "cancelled", cancelled_at: now });
  if (!moved) {
    // The final cut was approved (or the campaign moved) meanwhile: nothing to cancel.
    await supabaseAdmin.from(TABLE).update({ status: "withdrawn", resolution_note: "The campaign had moved on.", updated_at: now }).eq("id", row.id);
    throw new CampaignActionError("The campaign has moved on, so it can't be cancelled now.", 409);
  }

  const payment = await paidPayment(campaign.id);
  // Approved pieces are paid for good: never less than those (they may have been approved since the request).
  const floor = payment ? await piecesFloor(payment) : { cents: 0, bps: 0 };
  const split = payment ? splitPayment(payment, Math.max(shareBps, floor.bps)) : { payoutCents: 0, kaizoraCents: 0, refundCents: 0 };
  if (payment) {
    await refundPart(payment, split.refundCents, row.id, `Campaign cancelled (${status}).`);
    if (split.payoutCents > 0) {
      await supabaseAdmin.from("campaign_payments").update({ payout_cents: split.payoutCents }).eq("id", payment.id);
      await releasePayout({ ...payment, payout_cents: split.payoutCents });
    }
  }
  await supabaseAdmin
    .from(TABLE)
    .update({ refund_cents: split.refundCents, payout_cents: split.payoutCents, kaizora_cents: split.kaizoraCents, executed_at: now })
    .eq("id", row.id);

  await supabaseAdmin
    .from("campaign_quotes")
    .update({ status: "cancelled" })
    .eq("campaign_id", campaign.id)
    .in("status", ["negotiating", "ready", "needs_creator", "over_budget", "requested", "confirmed", "hired"]);
  await supabaseAdmin.from("campaign_posts").update({ status: "cancelled" }).eq("campaign_id", campaign.id).eq("status", "scheduled");

  const how = status === "resolved" ? "KAIZORA decided the dispute" : status === "auto_accepted" ? "Nobody answered in time, so it was accepted" : "The request was accepted";
  const money = `${formatUsd(split.payoutCents)} to the creator, ${formatUsd(split.refundCents)} back to the brand`;
  await logEvent(campaign.id, {
    actor: "system",
    kind: "cancelled",
    message: `Cancelled. ${how}: ${money}.${extra.resolution_note ? ` ${extra.resolution_note}` : ""}`,
    data: { cancellation_id: row.id, share_bps: Math.max(shareBps, floor.bps) },
  });
  for (const side of ["brand", "creator"] as const) {
    await notify({
      userId: userFor(campaign, side),
      campaignId: campaign.id,
      title: `${campaign.name} was cancelled`,
      body: `${how}: ${money}.${side === "brand" && split.refundCents > 0 ? " Refunds reach your card in 5–10 business days." : ""}`,
      link: linkFor(campaign, side),
      email: { subject: `${campaign.name} was cancelled`, action: "Open the campaign" },
    });
  }
}

/** The answer window ran out: the proposal is accepted. */
export async function sweepCancellations(): Promise<number> {
  const { data, error } = await supabaseAdmin.from(TABLE).select("*").eq("status", "open").lt("respond_by", new Date().toISOString()).limit(50);
  if (error) return 0;
  let done = 0;
  for (const row of (data ?? []) as CancellationRow[]) {
    const campaign = await loadCampaign(row.campaign_id);
    if (!campaign) continue;
    try {
      await executeCancellation(campaign, row, row.creator_share_bps, "auto_accepted");
      done += 1;
    } catch (error) {
      console.error("[campaigns/cancellations] auto-accept failed", row.id, error);
    }
  }
  return done;
}

/** The superadmin decides a dispute: the creator's share of the price, and a note both sides see. */
export async function resolveDispute(id: string, adminId: string, shareBps: number, note: string | null): Promise<void> {
  const { data } = await supabaseAdmin.from(TABLE).select("*").eq("id", id).maybeSingle();
  const row = data as CancellationRow | null;
  if (!row || row.status !== "disputed") throw new CampaignActionError("This dispute isn't waiting for a decision.", 409);
  const campaign = await loadCampaign(row.campaign_id);
  if (!campaign) throw new CampaignActionError("Campaign not found.", 404);
  const share = Math.min(10000, Math.max(0, Math.round(shareBps)));
  const payment = await paidPayment(campaign.id);
  const floor = payment ? await piecesFloor(payment) : { cents: 0, bps: 0 };
  if (share < floor.bps) throw new CampaignActionError(`Approved pieces are already paid (${formatUsd(floor.cents)}): the creator gets at least that.`);
  await executeCancellation(campaign, row, share, "resolved", {
    resolved_share_bps: share,
    resolved_by: adminId,
    resolution_note: note?.trim().slice(0, 2000) || null,
  });
}

/** Requests for the superadmin: disputes first, then the ones still waiting for an answer. */
export async function listCancellationsForAdmin() {
  const { data, error } = await supabaseAdmin.from(TABLE).select("*").in("status", ["disputed", "open"]).order("created_at", { ascending: true }).limit(100);
  if (error) return [];
  const rows = (data ?? []) as CancellationRow[];
  return Promise.all(
    rows
      .sort((a, b) => (a.status === b.status ? 0 : a.status === "disputed" ? -1 : 1))
      .map(async (row) => {
        const campaign = await loadCampaign(row.campaign_id);
        const payment = await paidPayment(row.campaign_id);
        const deliverables = campaign ? await listDeliverables(campaign.id) : [];
        return {
          ...row,
          campaign: campaign ? { id: campaign.id, name: campaign.name, due_date: campaign.due_date, hired_at: campaign.hired_at } : null,
          payment: payment ? { total_cents: payment.total_cents, fee_cents: payment.fee_cents, paid_pieces_cents: (await piecesFloor(payment)).cents } : null,
          deliverables: deliverables.map((d) => ({ title: d.title, status: d.status })),
        };
      }),
  );
}

// ── Deliveries nobody reviews ────────────────────────────────────────────────

/** A delivery waiting for review past the review days is approved, so the creator's money isn't held forever. */
export async function autoApproveDeliveries(): Promise<number> {
  const settings = await loadCancellationSettings();
  const { data: waiting } = await supabaseAdmin.from("campaign_deliverables").select("id, campaign_id").eq("status", "in_review").limit(200);
  let approved = 0;
  for (const deliverable of waiting ?? []) {
    const { data: submission } = await supabaseAdmin
      .from("campaign_submissions")
      .select("id, ready_at, created_at, review, status")
      .eq("deliverable_id", deliverable.id)
      .eq("status", "ready")
      .is("review", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!submission || !dueForAutoApproval((submission.ready_at as string | null) ?? (submission.created_at as string), Date.now(), settings)) continue;
    const campaign = await loadCampaign(deliverable.campaign_id as string);
    // The brand's own agent's work is the brand's to approve; an open cancellation waits for its answer.
    if (!campaign || campaign.status !== "in_production" || productionOf(campaign) !== "creator") continue;
    if (await openCancellation(campaign.id)) continue;
    try {
      await reviewSubmission(campaign, submission.id as string, "approve", null, "system");
      approved += 1;
    } catch (error) {
      console.error("[campaigns/cancellations] auto-approve failed", deliverable.id, error);
    }
  }
  return approved;
}
