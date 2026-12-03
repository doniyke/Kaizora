// Charles 2026-11-30, on "Rates and your agent": "I'm not sure if this card gives enough detail."
import test from "node:test";
import assert from "node:assert/strict";

const { rateExample } = await import(new URL("../lib/campaigns/rateExample.ts", import.meta.url).href);
const { creatorPrice } = await import(new URL("../lib/campaigns/pricing.ts", import.meta.url).href);

const terms = { rates: { short_video: 10_000 }, minimum_cents: 0, flexibility_percent: 10, turnaround_days: 7, agent_can_accept: false };
const brief = { work: "short_video", pieces: 2, usage: "organic", term_months: 3, exclusive: false, rush: false };
const today = new Date("2026-12-02T12:00:00Z");

test("a plain brief: the rate times the pieces, less the fee", () => {
  const e = rateExample(terms, brief, 15, today);
  assert.equal(e.base, "$100 × 2 pieces = $200");
  assert.deepEqual(e.extras, []);
  assert.equal(e.brandPays, 20_000);
  assert.equal(e.fee, 3_000);
  assert.equal(e.youReceive, 17_000);
  assert.deepEqual(e.agent.map((a: { budget: string }) => a.budget), ["$200 or more", "$180 to $200", "Under $180"]);
});

test("every extra the brief asks for is named, and the total is the real rules' total", () => {
  const full = { ...brief, pieces: 3, usage: "organic", term_months: 12, exclusive: true, rush: true };
  const e = rateExample(terms, full, 15, today);
  assert.deepEqual(e.extras.map((x: { percent: string }) => x.percent), ["+25%", "+30%", "+25%"]);
  const real = creatorPrice(terms, [{ format: "tiktok_video", quantity: 3 }], { usage: "organic", term_months: 12, territory: "us", exclusivity: "exclusive" }, { dueDate: "2026-12-05", today });
  assert.equal(e.brandPays, real.ask_cents);
});

test("the agent's rules follow the creator's own settings", () => {
  const firm = rateExample({ ...terms, flexibility_percent: 0, agent_can_accept: true }, brief, 15, today);
  assert.deepEqual(firm.agent.map((a: { budget: string }) => a.budget), ["$200 or more", "Under $200"], "no flexibility: no middle step");
  assert.match(firm.agent[0].does, /hire you right away/);
  const minimum = rateExample({ ...terms, minimum_cents: 50_000 }, brief, 15, today);
  assert.equal(minimum.brandPays, 50_000);
  assert.equal(minimum.minimumApplied, true);
  assert.equal(rateExample(terms, { ...brief, work: "audio" }, 15, today), null, "no rate for that work");
});
