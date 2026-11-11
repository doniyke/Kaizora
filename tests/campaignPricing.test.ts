import test from "node:test";
import assert from "node:assert/strict";

const {
  creatorPrice,
  creatorReceives,
  feeFor,
  negotiate,
  rightsMultiplier,
  roundPrice,
} = await import(new URL("../lib/campaigns/pricing.ts", import.meta.url).href);
const { DEFAULT_RIGHTS, normalizePlan, normalizeRights } = await import(
  new URL("../lib/campaigns/catalog.ts", import.meta.url).href
);

const TODAY = new Date("2026-10-24T12:00:00Z");
const TERMS = {
  rates: { short_video: 30_000, photo: 12_000 },
  minimum_cents: 0,
  flexibility_percent: 20,
  turnaround_days: 7,
  agent_can_accept: true,
};

test("rights multiply the price: wider usage, longer terms and exclusivity cost more", () => {
  assert.equal(rightsMultiplier(DEFAULT_RIGHTS), 1.25);
  assert.equal(rightsMultiplier({ usage: "organic", term_months: 3, territory: "worldwide", exclusivity: "none" }), 1);
  assert.equal(rightsMultiplier({ usage: "paid", term_months: 12, territory: "us", exclusivity: "exclusive" }), 2.11);
  assert.equal(rightsMultiplier({ usage: "all_media", term_months: 0, territory: "worldwide", exclusivity: "exclusive" }), 3.33);
});

test("prices round to whole dollars under $100 and to $5 above", () => {
  assert.equal(roundPrice(4_449), 4_400);
  assert.equal(roundPrice(12_340), 12_500);
  assert.equal(roundPrice(12_240), 12_000);
  assert.equal(roundPrice(0), 0);
});

test("a creator's price adds up their rates, the rights and a rush", () => {
  const plan = normalizePlan([{ format: "instagram_reel", quantity: 2 }, { format: "instagram_photo", quantity: 1 }]);
  const price = creatorPrice(TERMS, plan, { ...DEFAULT_RIGHTS, term_months: 3 }, { dueDate: "2026-11-30", today: TODAY });
  assert.ok(price);
  assert.equal(price.breakdown.base_cents, 72_000);
  assert.equal(price.ask_cents, 72_000);
  assert.equal(price.floor_cents, 57_500);
  assert.equal(price.breakdown.rush_multiplier, 1);

  const rushed = creatorPrice(TERMS, plan, { ...DEFAULT_RIGHTS, term_months: 3 }, { dueDate: "2026-10-27", today: TODAY });
  assert.equal(rushed?.breakdown.rush_multiplier, 1.25);
  assert.equal(rushed?.ask_cents, 90_000);
});

test("no rate for something the job needs means no price", () => {
  const plan = normalizePlan([{ format: "voiceover", quantity: 1 }]);
  assert.equal(creatorPrice(TERMS, plan, DEFAULT_RIGHTS, { dueDate: null, today: TODAY }), null);
});

test("the creator's minimum lifts both the full price and the floor", () => {
  const plan = normalizePlan([{ format: "instagram_photo", quantity: 1 }]);
  const price = creatorPrice({ ...TERMS, minimum_cents: 50_000 }, plan, DEFAULT_RIGHTS, { dueDate: null, today: TODAY });
  assert.equal(price?.ask_cents, 50_000);
  assert.equal(price?.floor_cents, 50_000);
  assert.equal(price?.breakdown.minimum_applied, true);
});

test("the fee comes out of the creator's side: the brand pays only the price", () => {
  const price = 60_000;
  const fee = feeFor(price, 15);
  assert.equal(fee, 9_000);
  assert.equal(creatorReceives({ total_cents: price, fee_cents: fee }), 51_000);
});

test("a quote made when the fee sat on top still pays the creator the full price", () => {
  assert.equal(creatorReceives({ total_cents: 66_000, fee_cents: 6_000 }), 60_000);
});

test("no agreed price means nothing to receive", () => {
  assert.equal(creatorReceives({ total_cents: null, fee_cents: null }), null);
});

test("within budget, the brand's agent offers the full price and it's agreed", () => {
  const outcome = negotiate({ ask_cents: 60_000, floor_cents: 48_000, ceiling_cents: 90_000, agent_can_accept: true });
  assert.equal(outcome.status, "ready");
  assert.equal(outcome.price_cents, 60_000);
  assert.deepEqual(outcome.steps.map((step: { action: string }) => step.action), ["offer", "accept"]);
});

test("a short budget is met if it's above the creator's floor", () => {
  const outcome = negotiate({ ask_cents: 60_000, floor_cents: 48_000, ceiling_cents: 50_000, agent_can_accept: false });
  assert.equal(outcome.status, "needs_creator");
  assert.equal(outcome.price_cents, 50_000);
});

test("below the creator's floor there's no deal, and the counter is the floor", () => {
  const outcome = negotiate({ ask_cents: 60_000, floor_cents: 48_000, ceiling_cents: 40_000, agent_can_accept: true });
  assert.equal(outcome.status, "over_budget");
  assert.equal(outcome.price_cents, null);
  assert.equal(outcome.counter_cents, 48_000);
  assert.deepEqual(outcome.steps.map((step: { action: string }) => step.action), ["offer", "counter", "decline"]);
});

test("plans keep known formats, merge repeats and cap quantities", () => {
  assert.deepEqual(
    normalizePlan([
      { format: "tiktok_video", quantity: 2 },
      { format: "tiktok_video", quantity: 9 },
      { format: "made_up", quantity: 1 },
      { format: "instagram_reel", quantity: 0 },
    ]),
    [{ format: "tiktok_video", quantity: 6 }],
  );
});

test("unknown rights fall back to the defaults", () => {
  assert.deepEqual(normalizeRights({ usage: "billboards", term_months: 7, exclusivity: "exclusive" }), {
    ...DEFAULT_RIGHTS,
    exclusivity: "exclusive",
  });
});
