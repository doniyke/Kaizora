// Relative so this module stays importable from the node:test runner, which
// does not resolve the "@/" path alias.
import { isCreditsExpired } from "./creditExpiry.ts";
import { NEW_PLAN_MONTHLY_CREDITS } from "./creditScale.ts";

// Since the repricing (lib/creditScale.ts): the same plan prices, 5.4× the credits (200 → 1,080, 700 → 3,780,
// 1,300 → 7,020), so the cheapest credit (Pro annual) matches the $50 pack's.
export const PLAN_MONTHLY_CREDITS: Record<string, number> = { ...NEW_PLAN_MONTHLY_CREDITS };

/**
 * Every column getCreditBuckets() reads. Select this instead of listing the
 * columns by hand: a query that leaves a bucket out does not fail, it just
 * computes a smaller balance.
 */
export const CREDIT_BUCKET_COLUMNS =
  "balance, subscription_credits, purchased_credits, bonus_credits, bonus_expires_at";

export type CreditBuckets = {
  subscriptionCredits: number;
  purchasedCredits: number;
  /** Welcome credits still inside their expiry window. 0 once the window closes. */
  bonusCredits: number;
  bonusExpiresAt: string | null;
  /** True when a bonus grant existed but its window has already closed. */
  bonusExpired: boolean;
  totalBalance: number;
};

type CreditRowLike = {
  subscription_credits?: number | null;
  purchased_credits?: number | null;
  bonus_credits?: number | null;
  bonus_expires_at?: string | null;
  balance?: number | null;
  total_purchased?: number | null;
};

export function normalizePlanKey(planId: string | null | undefined) {
  return (planId || "").trim().toLowerCase();
}

export function getPlanMonthlyCredits(
  planId: string | null | undefined,
  fallbackCredits?: number | null,
) {
  const normalized = normalizePlanKey(planId);
  if (normalized in PLAN_MONTHLY_CREDITS) {
    return PLAN_MONTHLY_CREDITS[normalized];
  }

  return Number(fallbackCredits) > 0 ? Number(fallbackCredits) : 0;
}

export function getCreditBuckets(row: CreditRowLike | null | undefined): CreditBuckets {
  if (!row) {
    return {
      subscriptionCredits: 0,
      purchasedCredits: 0,
      bonusCredits: 0,
      bonusExpiresAt: null,
      bonusExpired: false,
      totalBalance: 0,
    };
  }

  const hasExplicitBuckets =
    row.subscription_credits != null || row.purchased_credits != null;

  const subscriptionCredits = hasExplicitBuckets
    ? Math.max(0, Number(row.subscription_credits || 0))
    : 0;
  const purchasedCredits = hasExplicitBuckets
    ? Math.max(0, Number(row.purchased_credits || 0))
    : Math.max(0, Number(row.balance || 0));

  // Expiry is enforced here, at read time, not by the nightly sweep. The sweep
  // is bookkeeping — this is what actually stops expired credits being spent,
  // so the rule holds even if the job never runs.
  const bonusExpiresAt = row.bonus_expires_at ?? null;
  const rawBonusCredits = Math.max(0, Number(row.bonus_credits || 0));
  const bonusExpired = rawBonusCredits > 0 && isCreditsExpired(bonusExpiresAt);
  const bonusCredits = bonusExpired ? 0 : rawBonusCredits;

  return {
    subscriptionCredits,
    purchasedCredits,
    bonusCredits,
    bonusExpiresAt,
    bonusExpired,
    totalBalance: subscriptionCredits + purchasedCredits + bonusCredits,
  };
}

/**
 * Build a `user_credits` update.
 *
 * The bonus bucket is only written when `bonusCredits` is passed. Callers that
 * leave it out — subscription cancellation, for instance — leave a user's
 * welcome credits alone rather than silently zeroing them.
 *
 * `balance` is a denormalised total. A database trigger recomputes it from the
 * three buckets on every write, so the value here is a best effort for
 * environments where that migration has not been applied yet.
 */
export function buildCreditUpdate(
  subscriptionCredits: number,
  purchasedCredits: number,
  bonusCredits?: number,
  bonusExpiresAt?: string | null,
) {
  const safeSubscriptionCredits = Math.max(0, subscriptionCredits);
  const safePurchasedCredits = Math.max(0, purchasedCredits);
  const base = {
    subscription_credits: safeSubscriptionCredits,
    purchased_credits: safePurchasedCredits,
    balance: safeSubscriptionCredits + safePurchasedCredits,
    updated_at: new Date().toISOString(),
  };

  if (bonusCredits === undefined) return base;

  const safeBonusCredits = Math.max(0, bonusCredits);
  return {
    ...base,
    bonus_credits: safeBonusCredits,
    // Drop the expiry date along with the last bonus credit, so a spent-out
    // grant does not leave a stale date behind.
    bonus_expires_at: safeBonusCredits > 0 ? bonusExpiresAt ?? null : null,
    balance: base.balance + safeBonusCredits,
  };
}

export type CreditSpend = {
  bonusDebit: number;
  subscriptionDebit: number;
  purchasedDebit: number;
  nextBonusCredits: number;
  nextSubscriptionCredits: number;
  nextPurchasedCredits: number;
  newBalance: number;
};

/**
 * Work out which buckets a charge comes out of.
 *
 * Bonus credits go first. They are the only bucket with a hard deadline that
 * never comes back — subscription credits refill next cycle and purchased
 * credits keep — so spending anything else ahead of them would burn a user's
 * money while their free credits ticked toward expiry.
 *
 * Expects buckets from getCreditBuckets(), where an expired bonus already
 * reads as 0. Callers must check affordability first.
 */
export function applyCreditSpend(buckets: CreditBuckets, cost: number): CreditSpend {
  const bonusDebit = Math.min(buckets.bonusCredits, cost);
  const subscriptionDebit = Math.min(
    buckets.subscriptionCredits,
    cost - bonusDebit,
  );
  const purchasedDebit = cost - bonusDebit - subscriptionDebit;

  const nextBonusCredits = buckets.bonusCredits - bonusDebit;
  const nextSubscriptionCredits = buckets.subscriptionCredits - subscriptionDebit;
  const nextPurchasedCredits = buckets.purchasedCredits - purchasedDebit;

  return {
    bonusDebit,
    subscriptionDebit,
    purchasedDebit,
    nextBonusCredits,
    nextSubscriptionCredits,
    nextPurchasedCredits,
    newBalance:
      nextBonusCredits + nextSubscriptionCredits + nextPurchasedCredits,
  };
}
