// Cancelling a campaign once a creator is hired, fair to both sides (Charles 2026-11-16), on the
// pattern of Fiverr's Resolution Center: either side asks, with a reason; the other side accepts or
// disputes within a window; no answer accepts it; a dispute is decided by KAIZORA with the money held.
//
// What the creator keeps of the held payment depends on what was done:
//   - the brand cancels: approved deliverables in full, the one(s) delivered but not yet approved at
//     the in-progress share; nothing delivered, after the grace period: the kill fee, 0% by default
//     like Fiverr (Charles 2026-11-16: "Match Fiverr", "to avoid scams"), but the creator is asked
//     and can dispute; nothing delivered and the due date passed: nothing, at once (the creator is late);
//   - the creator cancels: approved deliverables only.
// KAIZORA's fee is kept on the creator's part only; the brand gets the rest back.
// The numbers are superadmin settings (platform_settings). Pure.

export type CancellationSettings = {
  /** How long the other side has to accept or dispute; no answer accepts. */
  responseHours: number;
  /** A brand that cancels this soon after hiring, with nothing delivered, gets everything back. */
  graceHours: number;
  /** What the creator keeps when the brand cancels after the grace period with nothing delivered. */
  killFeePercent: number;
  /** What a delivered but not yet approved deliverable is worth to the creator when the brand cancels. */
  inProgressPercent: number;
  /** A delivery nobody reviews is approved after this many days. */
  autoApproveDays: number;
};

export const CANCELLATION_DEFAULTS: CancellationSettings = {
  responseHours: 48,
  graceHours: 24,
  // Charles 2026-11-16: "Match Fiverr" (a cancelled order there is a full refund).
  killFeePercent: 0,
  inProgressPercent: 50,
  autoApproveDays: 3,
};

/** platform_settings key per setting. */
export const CANCELLATION_SETTING_KEYS: Record<keyof CancellationSettings, string> = {
  responseHours: "campaign_cancel_response_hours",
  graceHours: "campaign_cancel_grace_hours",
  killFeePercent: "campaign_cancel_kill_fee_percent",
  inProgressPercent: "campaign_cancel_in_progress_percent",
  autoApproveDays: "campaign_delivery_auto_approve_days",
};

/** The allowed range per setting (superadmin input is clamped to it). */
export const CANCELLATION_SETTING_RANGES: Record<keyof CancellationSettings, [number, number]> = {
  responseHours: [1, 336],
  graceHours: [0, 168],
  killFeePercent: [0, 100],
  inProgressPercent: [0, 100],
  autoApproveDays: [1, 30],
};

/** Settings from stored numbers: anything missing or out of range falls back to the default (clamped). */
export function cancellationSettingsFrom(stored: Partial<Record<keyof CancellationSettings, unknown>>): CancellationSettings {
  const out = { ...CANCELLATION_DEFAULTS };
  for (const key of Object.keys(CANCELLATION_DEFAULTS) as Array<keyof CancellationSettings>) {
    const value = Number(stored[key]);
    if (stored[key] === null || stored[key] === undefined || !Number.isFinite(value)) continue;
    const [min, max] = CANCELLATION_SETTING_RANGES[key];
    out[key] = Math.min(max, Math.max(min, value));
  }
  return out;
}

export type CancellationRule = "grace" | "late" | "kill_fee" | "work_done" | "approved_only" | "counter";

export type ShareBasis = {
  rule: CancellationRule;
  approved: number;
  inProgress: number;
  total: number;
};

const DELIVERED_NOT_APPROVED = new Set(["checking", "in_review", "changes_requested"]);

/**
 * The creator's proposed share of the price, in basis points (10000 = all), and what it is based on.
 * `deliverables` are the campaign's deliverables with their status.
 */
export function proposedCreatorShare(input: {
  by: "brand" | "creator";
  deliverables: ReadonlyArray<{ status: string }>;
  hiredAt: string | null;
  dueDate: string | null;
  now: number;
  settings: CancellationSettings;
}): { shareBps: number; basis: ShareBasis } {
  const total = Math.max(1, input.deliverables.length);
  const approved = input.deliverables.filter((d) => d.status === "approved").length;
  const inProgress = input.deliverables.filter((d) => DELIVERED_NOT_APPROVED.has(d.status)).length;
  const basis = (rule: CancellationRule): ShareBasis => ({ rule, approved, inProgress, total: input.deliverables.length });
  const bps = (share: number) => Math.round(Math.min(1, Math.max(0, share)) * 10000);

  if (input.by === "creator") return { shareBps: bps(approved / total), basis: basis("approved_only") };

  const done = approved / total + (inProgress / total) * (input.settings.inProgressPercent / 100);
  if (done > 0) return { shareBps: bps(done), basis: basis("work_done") };
  // Nothing delivered yet.
  const due = input.dueDate ? Date.parse(`${input.dueDate}T23:59:59Z`) : NaN;
  if (Number.isFinite(due) && input.now > due) return { shareBps: 0, basis: basis("late") };
  const hired = input.hiredAt ? Date.parse(input.hiredAt) : NaN;
  if (!Number.isFinite(hired) || input.now - hired <= input.settings.graceHours * 3_600_000) return { shareBps: 0, basis: basis("grace") };
  return { shareBps: bps(input.settings.killFeePercent / 100), basis: basis("kill_fee") };
}

/** How the held payment splits for a creator share: what the creator gets, KAIZORA keeps, the brand gets back. */
export function splitPayment(payment: { total_cents: number; fee_cents: number | null }, shareBps: number): { payoutCents: number; kaizoraCents: number; refundCents: number } {
  const share = Math.min(10000, Math.max(0, Math.round(shareBps))) / 10000;
  const fee = Math.max(0, payment.fee_cents ?? 0);
  const creatorPart = Math.max(0, payment.total_cents - fee);
  const payoutCents = Math.round(creatorPart * share);
  const kaizoraCents = Math.round(fee * share);
  const refundCents = Math.max(0, payment.total_cents - payoutCents - kaizoraCents);
  return { payoutCents, kaizoraCents, refundCents };
}

/** When the other side's time to answer runs out. */
export function respondByFrom(now: number, settings: CancellationSettings): string {
  return new Date(now + settings.responseHours * 3_600_000).toISOString();
}

/** A delivery ready this long ago with no review is approved automatically. */
export function dueForAutoApproval(readyAt: string | null, now: number, settings: CancellationSettings): boolean {
  const ready = readyAt ? Date.parse(readyAt) : NaN;
  return Number.isFinite(ready) && now - ready >= settings.autoApproveDays * 86_400_000;
}

/** What the proposal says, in plain words, for the side that is asked. */
export function shareSentence(basis: ShareBasis, money: { payout: string; refund: string; payoutCents: number }): string {
  switch (basis.rule) {
    case "grace":
      return `Cancelled soon after hiring with nothing delivered: the brand gets ${money.refund} back.`;
    case "late":
      return `Nothing was delivered by the due date: the brand gets ${money.refund} back.`;
    case "kill_fee":
      return money.payoutCents > 0
        ? `Nothing delivered yet, but the work had started: the creator keeps ${money.payout} (kill fee) and the brand gets ${money.refund} back.`
        : `Nothing delivered yet: the brand gets ${money.refund} back. If the work had started, the creator can dispute it.`;
    case "work_done":
      return `${basis.approved} of ${basis.total} approved${basis.inProgress ? `, ${basis.inProgress} delivered and waiting for review` : ""}: the creator gets ${money.payout} and the brand gets ${money.refund} back.`;
    case "approved_only":
      return `The creator stops: they're paid for the ${basis.approved} of ${basis.total} approved (${money.payout}) and the brand gets ${money.refund} back.`;
    case "counter":
      return `Counter-offer: the creator gets ${money.payout} and the brand gets ${money.refund} back.`;
  }
}
