// The credit repricing (Charles 2026-12-05: packs $10/500, $30/1,500, $50/3,500, "Yes proceed"; 12-09 "Got it" to
// "plans, welcome credits and current balances must move in the same release, or existing customers lose about
// 80% of what they bought"). Everything held in credits moves by exactly 5.4, once.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const scale = await import(new URL("../lib/creditScale.ts", import.meta.url).href);
const buckets = await import(new URL("../lib/creditBuckets.ts", import.meta.url).href);
const margin = await import(new URL("../lib/remix/marginRules.ts", import.meta.url).href);
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("5.4 is the old cheapest credit over the new one, and amounts round up so nobody gets less", () => {
  assert.equal(scale.CREDIT_SCALE, 5.4);
  assert.equal(scale.rescaleCredits(1300), 7020, "the $125 pack's 1,300 credits: 58 Budget 10 s videos, as before");
  assert.equal(scale.rescaleCredits(700), 3780);
  assert.equal(scale.rescaleCredits(200), 1080);
  assert.equal(scale.rescaleCredits(50), 270, "welcome credits");
  assert.equal(scale.rescaleCredits(1), 6, "5.4 rounds up");
  assert.equal(scale.rescaleCredits(0), 0);
  assert.equal(scale.rescaleCredits(-3), 0);
  assert.equal(scale.NEW_WELCOME_CREDITS, 270);
});

test("Charles's packs, and plans at the same price with 5.4× the credits", () => {
  assert.deepEqual(scale.NEW_PACKS.map((p: { price: number; credits: number }) => [p.price, p.credits]), [[10, 500], [30, 1500], [50, 3500]]);
  assert.deepEqual({ ...buckets.PLAN_MONTHLY_CREDITS }, { starter: 1080, creator: 3780, pro: 7020 });
  assert.equal(buckets.getPlanMonthlyCredits("Pro"), 7020);
});

test("the annual plans no longer undercut the packs: the cheapest credit is the $50 pack's, give or take 0.3%", () => {
  const values = scale.creditValues();
  const cheapest = Math.min(...values.map((v: { usd: number }) => v.usd));
  assert.equal(cheapest, margin.CHEAPEST_CREDIT_USD);
  assert.ok(Math.abs(cheapest - 50 / 3500) / (50 / 3500) < 0.003, `${cheapest}`);
  // Every task keeps 40% at every way to buy a credit.
  for (const row of margin.REMIX_PRICE_LIST as Array<{ action: string; credits: number; worstUsd: number; verified?: false }>) {
    if (row.verified === false) continue;
    for (const v of values) assert.ok(margin.marginAt(row.credits, row.worstUsd, v.usd) >= 0.4, `${row.action} at ${v.how}`);
  }
});

test("the migration moves everything in one step, once", () => {
  const sql = read("supabase/migrations/20261210_credit_rescale.sql");
  assert.match(sql, /if exists \(select 1 from public\.platform_settings where key = 'credit_rescale_20261210'\) then\n\s+raise notice/);
  assert.match(sql, /insert into public\.platform_settings \(key, value_number, updated_at\) values \('credit_rescale_20261210', 5\.4, now\(\)\);/);
  for (const bucket of ["purchased_credits", "subscription_credits", "bonus_credits", "total_purchased", "total_spent"]) {
    assert.match(sql, new RegExp(`${bucket} = ceil\\(coalesce\\(`), bucket);
  }
  assert.match(sql, /update public\.remix_credit_reservations set[\s\S]+where status = 'reserved';/, "credits held for running work");
  assert.match(sql, /credits = ceil\(credits \* 54 \/ 10\.0\)::integer,\n\s+updated_at = now\(\);/, "plan credits");
  assert.match(sql, /\(values \('starter_creator', 10, 500\), \('creator', 30, 1500\), \('pro', 50, 3500\)\)/, "packs keep their ids for auto top-ups");
  assert.match(sql, /update public\.balance_notification_settings set threshold = ceil\(threshold \* 54 \/ 10\.0\)/);
  assert.match(sql, /update public\.auto_topup_settings set threshold = ceil\(threshold \* 54 \/ 10\.0\)/);
  assert.match(sql, /values \('signup_welcome_credits', 270, now\(\)\)\n\s+on conflict \(key\) do update set value_number = ceil\(platform_settings\.value_number \* 54 \/ 10\.0\)/);
  const rollback = read("supabase/rollbacks/20261210_credit_rescale_rollback.sql");
  assert.match(rollback, /floor\(coalesce\(purchased_credits, 0\) \* 10 \/ 54\.0\)/, "the exact inverse of rounding up");
  assert.match(rollback, /delete from public\.platform_settings where key = 'credit_rescale_20261210';/);
  assert.equal(read("lib/welcomeCredits.ts").includes("export const DEFAULT_SIGNUP_WELCOME_CREDITS = 270;"), true);
});

test("subscriptions renew at the new credit count, not the one saved before the rescale", () => {
  const sql = read("supabase/migrations/20261210_credit_rescale.sql");
  assert.match(sql, /update public\.user_credit_subscriptions set\n\s+credits_per_cycle = ceil\(credits_per_cycle \* 54 \/ 10\.0\)::integer,/);
  const rollback = read("supabase/rollbacks/20261210_credit_rescale_rollback.sql");
  assert.match(rollback, /credits_per_cycle = floor\(credits_per_cycle \* 10 \/ 54\.0\)::integer,/);
  // Stripe metadata keeps the credit count from checkout (old scale, and unchanged by a plan switch in the portal).
  const webhook = read("app/api/webhooks/stripe/route.ts");
  const credits = webhook.slice(webhook.indexOf("const creditsPerCycle ="), webhook.indexOf("const periodEnd = getSubscriptionPeriodEnd"));
  assert.ok(credits.indexOf("getCreditPlanCredits(planId)") > -1, "reads the plan row");
  assert.ok(credits.indexOf("getCreditPlanCredits(planId)") < credits.indexOf("Number(metadata.credits)"), "the plan row before metadata");
});
