// The credit repricing (Charles 2026-12-05, approved: "Yes proceed"; explained 12-09: "Got it"). Packs become
// $10 for 500, $30 for 1,500 and $50 for 3,500 credits, so a credit is worth about 5.4× less than it was: the
// cheapest credit before was the Pro annual plan's, $1,200 for 12 × 1,300 ($0.0769); now the $50 pack's ($0.0143).
//
// Everything held in credits moves by the same 5.4 on the day prices change, so nobody loses what they paid for:
// every balance, the credits a plan gives each month (plan prices stay), welcome credits (50 → 270), balance
// alerts and auto top-up thresholds. The price of each task moves too (lib/remix/marginRules.ts). The migration
// is supabase/migrations/20261210_credit_rescale.sql; it runs once. Pure.

/** Old cheapest credit ÷ new: 7,020 ÷ 1,300, exactly 5.4. */
export const CREDIT_SCALE_TENTHS = 54;
export const CREDIT_SCALE = CREDIT_SCALE_TENTHS / 10;

/** An amount in old credits, in new credits: × 5.4, rounded up so nobody gets less. Whole-number arithmetic. */
export function rescaleCredits(credits: number): number {
  if (!Number.isFinite(credits) || credits <= 0) return 0;
  return Math.ceil((Math.round(credits) * CREDIT_SCALE_TENTHS) / 10);
}

/** The packs, by the ids they already have (auto top-ups point at them). */
export const NEW_PACKS = [
  { id: "starter_creator", name: "Starter Pack", price: 10, credits: 500 },
  { id: "creator", name: "Creator Pack", price: 30, credits: 1500 },
  { id: "pro", name: "Pro Pack", price: 50, credits: 3500 },
] as const;

/** Each plan's monthly credits after the change; the plans keep their prices. */
export const NEW_PLAN_MONTHLY_CREDITS = { starter: rescaleCredits(200), creator: rescaleCredits(700), pro: rescaleCredits(1300) } as const;

/** Welcome credits for a new account: 50 → 270, the same value as before. */
export const NEW_WELCOME_CREDITS = rescaleCredits(50);

/** What one credit is worth at most, in USD, for each way to buy one (the margin floor is held at the lowest). */
export function creditValues(): Array<{ how: string; usd: number }> {
  const packs = NEW_PACKS.map((pack) => ({ how: `${pack.name} ($${pack.price})`, usd: pack.price / pack.credits }));
  const plans = [
    { how: "Starter plan, annual ($240 a year)", usd: 240 / (12 * NEW_PLAN_MONTHLY_CREDITS.starter) },
    { how: "Creator plan, annual ($720 a year)", usd: 720 / (12 * NEW_PLAN_MONTHLY_CREDITS.creator) },
    { how: "Pro plan, annual ($1,200 a year)", usd: 1200 / (12 * NEW_PLAN_MONTHLY_CREDITS.pro) },
  ];
  return [...packs, ...plans];
}
