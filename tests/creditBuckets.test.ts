import test from "node:test";
import assert from "node:assert/strict";

const { applyCreditSpend, buildCreditUpdate, getCreditBuckets } = await import(
  new URL("../lib/creditBuckets.ts", import.meta.url).href
);

const inDays = (days: number) =>
  new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();

test("an unexpired bonus counts toward the spendable balance", () => {
  const buckets = getCreditBuckets({
    subscription_credits: 100,
    purchased_credits: 40,
    bonus_credits: 50,
    bonus_expires_at: inDays(10),
  });

  assert.equal(buckets.bonusCredits, 50);
  assert.equal(buckets.bonusExpired, false);
  assert.equal(buckets.totalBalance, 190);
});

test("an expired bonus is unspendable even before the sweep runs", () => {
  const buckets = getCreditBuckets({
    subscription_credits: 100,
    purchased_credits: 40,
    bonus_credits: 50,
    bonus_expires_at: inDays(-1),
  });

  assert.equal(buckets.bonusCredits, 0);
  assert.equal(buckets.bonusExpired, true);
  assert.equal(buckets.totalBalance, 140);
});

test("a bonus with no expiry date never expires", () => {
  const buckets = getCreditBuckets({
    subscription_credits: 0,
    purchased_credits: 0,
    bonus_credits: 50,
    bonus_expires_at: null,
  });

  assert.equal(buckets.bonusCredits, 50);
  assert.equal(buckets.bonusExpired, false);
});

test("legacy rows with no bucket columns still read their balance", () => {
  const buckets = getCreditBuckets({ balance: 75 });

  assert.equal(buckets.purchasedCredits, 75);
  assert.equal(buckets.bonusCredits, 0);
  assert.equal(buckets.totalBalance, 75);
});

test("spending draws the bonus down first", () => {
  const buckets = getCreditBuckets({
    subscription_credits: 100,
    purchased_credits: 40,
    bonus_credits: 50,
    bonus_expires_at: inDays(10),
  });

  const spend = applyCreditSpend(buckets, 30);

  assert.equal(spend.bonusDebit, 30);
  assert.equal(spend.subscriptionDebit, 0);
  assert.equal(spend.purchasedDebit, 0);
  assert.equal(spend.newBalance, 160);
});

test("a charge larger than the bonus spills into subscription, then purchased", () => {
  const buckets = getCreditBuckets({
    subscription_credits: 20,
    purchased_credits: 40,
    bonus_credits: 50,
    bonus_expires_at: inDays(10),
  });

  const spend = applyCreditSpend(buckets, 85);

  assert.equal(spend.bonusDebit, 50);
  assert.equal(spend.subscriptionDebit, 20);
  assert.equal(spend.purchasedDebit, 15);
  assert.equal(spend.nextBonusCredits, 0);
  assert.equal(spend.nextSubscriptionCredits, 0);
  assert.equal(spend.nextPurchasedCredits, 25);
  assert.equal(spend.newBalance, 25);
});

test("an expired bonus is not spent, so paid credits cover the charge", () => {
  const buckets = getCreditBuckets({
    subscription_credits: 0,
    purchased_credits: 40,
    bonus_credits: 50,
    bonus_expires_at: inDays(-1),
  });

  const spend = applyCreditSpend(buckets, 30);

  assert.equal(spend.bonusDebit, 0);
  assert.equal(spend.purchasedDebit, 30);
  assert.equal(spend.newBalance, 10);
});

test("omitting the bonus argument leaves the bucket untouched", () => {
  const update = buildCreditUpdate(200, 40);

  assert.equal("bonus_credits" in update, false);
  assert.equal("bonus_expires_at" in update, false);
  assert.equal(update.balance, 240);
});

test("passing the bonus writes it, and the balance includes it", () => {
  const expires = inDays(30);
  const update = buildCreditUpdate(200, 40, 50, expires);

  assert.equal(update.bonus_credits, 50);
  assert.equal(update.bonus_expires_at, expires);
  assert.equal(update.balance, 290);
});

test("spending the bonus to zero clears the expiry date with it", () => {
  const update = buildCreditUpdate(0, 10, 0, inDays(30));

  assert.equal(update.bonus_credits, 0);
  assert.equal(update.bonus_expires_at, null);
});
