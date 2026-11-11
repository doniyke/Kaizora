import test from "node:test";
import assert from "node:assert/strict";

const r = await import(new URL("../lib/marketplace/rules.ts", import.meta.url).href);

const brief = (o: Record<string, unknown> = {}) =>
  r.briefSchema.parse({
    title: "Athletic shoe TikTok ad",
    objective: "Launch the new running shoe to women 18-30",
    product: "Aero running shoe",
    platform: "TikTok",
    content_type: "video",
    creative_direction: "Energetic product video with fast cuts on a city running track",
    deliverables: ["15-second vertical video"],
    suggested_creator_category: "product_video",
    budget_max_cents: 50000,
    ...o,
  });

const creator = (o: Record<string, unknown> = {}) => ({
  creator_id: "c1", display_name: "A", categories: ["product_video"], content_types: ["video"], capabilities: [],
  base_price_cents: 30000, min_project_cents: null, turnaround_days: 5, available: true,
  rating: 4.8, rating_count: 12, completed_projects: 14,
  portfolio: [
    { id: "p1", title: "Running shoe launch video", category: "product_video", content_type: "video", description: "city track" },
    { id: "p2", title: "Sneaker product video", category: "product_video", content_type: "video", description: null },
    { id: "p3", title: "Watercolor portrait", category: "photography", content_type: "image", description: null },
  ],
  ...o,
});

test("17 statuses in Charles's order, plus cancelled", () => {
  assert.equal(r.PROJECT_STATUSES.length, 18);
  assert.equal(r.PROJECT_STATUSES[0], "brief_submitted");
  assert.equal(r.PROJECT_STATUSES[16], "distributed");
  for (const s of r.PROJECT_STATUSES) assert.ok(r.STATUS_LABELS[s], s);
});

test("status moves follow the workflow; no skipping to payment", () => {
  assert.ok(r.canTransition("brief_generated", "brief_approved"));
  assert.ok(r.canTransition("quote_submitted", "quote_requested"), "modification loops back");
  assert.ok(r.canTransition("brand_review", "production"), "changes requested loops back");
  assert.equal(r.canTransition("brief_submitted", "payment_processing"), false);
  assert.equal(r.canTransition("production", "completed"), false);
  assert.equal(r.canTransition("cancelled", "production"), false);
  assert.equal(r.canTransition("completed", "production"), false);
});

test("intake needs a real concept and a sane budget", () => {
  assert.equal(r.intakeSchema.safeParse({ concept: "ad" }).success, false);
  assert.ok(r.intakeSchema.safeParse({ concept: "Create a 15-second TikTok ad for our new athletic shoe" }).success);
  assert.equal(r.intakeSchema.safeParse({ concept: "Create a 15-second ad for shoes", budget_min_cents: 500, budget_max_cents: 100 }).success, false);
  assert.equal(r.intakeSchema.safeParse({ concept: "Create a 15-second ad for shoes", hack: 1 }).success, false);
});

test("generated briefs are validated; junk is refused, partial lists keep the good ones", () => {
  const good = { title: "Lifestyle ad", objective: "Show the shoe in daily life", creative_direction: "Morning run vlog style", deliverables: ["1 video"], suggested_creator_category: "social_ads" };
  const ok = r.parseBriefs(JSON.stringify({ briefs: [good, { title: "x" }, good] }));
  assert.ok(ok.ok);
  assert.equal(ok.briefs.length, 2);
  assert.equal(ok.briefs[0].content_type, "video", "defaults filled");
  assert.equal(r.parseBriefs("not json").ok, false);
  assert.equal(r.parseBriefs("[]").ok, false);
  assert.ok(r.parseBriefs("```json\n" + JSON.stringify([good]) + "\n```").ok, "code fences tolerated");
});

test("matching rewards demonstrated, relevant work over general activity", () => {
  const specialist = r.scoreCreator(brief(), creator());
  const generalist = r.scoreCreator(brief(), creator({
    creator_id: "c2", categories: ["photography"], content_types: ["image"],
    portfolio: [{ id: "x", title: "AI landscape images", category: "photography", content_type: "image", description: null }],
  }));
  assert.ok(specialist.score > generalist.score + 30, `${specialist.score} vs ${generalist.score}`);
  assert.deepEqual(specialist.portfolio_ids.slice(0, 2).sort(), ["p1", "p2"]);
  assert.equal(generalist.breakdown.category, 0);
});

test("over-budget and unavailable creators rank lower", () => {
  const base = r.scoreCreator(brief(), creator());
  const pricey = r.scoreCreator(brief(), creator({ base_price_cents: 120000 }));
  const away = r.scoreCreator(brief(), creator({ available: false }));
  assert.ok(pricey.score < base.score);
  assert.ok(away.score < base.score);
});

test("match explanations use only real numbers", () => {
  const m = r.scoreCreator(brief(), creator());
  assert.equal(m.explanation, "Matched because this creator works in Product videos, has 2 relevant portfolio examples, has completed 14 Kaizora projects, averages 4.8/5 from 12 ratings and prices within your budget.");
  const empty = r.scoreCreator(brief(), creator({ categories: [], portfolio: [], completed_projects: 0, rating: null, rating_count: 0, base_price_cents: null }));
  assert.match(empty.explanation, /little matching data yet/);
});

test("top three are returned in score order", () => {
  const list = [
    creator({ creator_id: "a" }),
    creator({ creator_id: "b", categories: [], portfolio: [] }),
    creator({ creator_id: "c", rating: 3, rating_count: 2 }),
    creator({ creator_id: "d", available: false }),
  ];
  const top = r.topMatches(brief(), list);
  assert.equal(top.length, 3);
  assert.equal(top[0].creator_id, "a");
  assert.ok(top[0].score >= top[1].score && top[1].score >= top[2].score);
});

test("quotes are validated and expire", () => {
  assert.equal(r.quoteSchema.safeParse({ amount_cents: 50 }).success, false);
  assert.ok(r.quoteSchema.safeParse({ amount_cents: 25000, delivery_date: "2026-11-30" }).success);
  assert.equal(r.quoteSchema.safeParse({ amount_cents: 25000, delivery_date: "next week" }).success, false);
  assert.ok(r.isQuoteExpired({ status: "submitted", expires_at: "2020-01-01T00:00:00Z" }));
  assert.equal(r.isQuoteExpired({ status: "approved", expires_at: "2020-01-01T00:00:00Z" }), false);
});

test("roles: brand, selected creator, contacted candidate, or nobody", () => {
  const p = { brand_id: "brand", creator_id: "chosen" };
  assert.equal(r.roleOn(p, "brand"), "brand");
  assert.equal(r.roleOn(p, "chosen"), "creator");
  assert.equal(r.roleOn(p, "c2", [{ creator_id: "c2", status: "contacted" }]), "candidate");
  assert.equal(r.roleOn(p, "c3", [{ creator_id: "c3", status: "proposed" }]), null, "proposed but not contacted sees nothing");
  assert.equal(r.roleOn(p, "stranger"), null);
});
