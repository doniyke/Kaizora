// Charles 2026-11-30, on "No creators fit this campaign yet — a bigger budget or wider niches find more":
// "How do we work around this"; "If the agent can't find a creator whats the backup plan."
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { gapMessage, matchGap } = await import(new URL("../lib/campaigns/matching.ts", import.meta.url).href);
const { normalizePlan } = await import(new URL("../lib/campaigns/catalog.ts", import.meta.url).href);
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// His "Summer 2027" campaign, as stored on staging.
const CAMPAIGN = {
  niches: ["fashion"],
  plan: normalizePlan([{ format: "instagram_story", quantity: 1 }, { format: "youtube_short", quantity: 1 }, { format: "tiktok_video", quantity: 1 }]),
  rights: { usage: "organic", term_months: 12, territory: "worldwide", exclusivity: "exclusive" },
  ceiling_cents: 50_000,
  due_date: "2026-12-30",
  today: new Date("2026-12-02T12:00:00Z"),
};
const creator = (id: string, rates: Record<string, number>, extra: Record<string, unknown> = {}) => ({
  user_id: id, niches: ["tech"], platforms: ["tiktok"], formats: ["video"], rates, minimum_cents: 0, flexibility_percent: 10, turnaround_days: 7,
  agent_can_accept: true, completed_campaigns: 0, on_time_campaigns: 0, deliverables_delivered: 0, deliverables_first_pass: 0,
  rating_count: 0, rating_average: null, hire_again_count: 0, portfolio_count: 0, ...extra,
});
const say = (profiles: object[], options: Record<string, unknown> = {}) =>
  gapMessage(matchGap(CAMPAIGN, profiles, options), { pool: options.pool, budget_cents: CAMPAIGN.ceiling_cents });

test("nobody open to briefs is said as it is: no budget would help", () => {
  assert.deepEqual(matchGap(CAMPAIGN, []), { kind: "nobody_open", suggested_budget_cents: null });
  assert.equal(say([]), "No creator is open to briefs right now.");
  assert.equal(say([creator("a", { short_video: 10_000 })], { pool: "team_only", team: [] }), "None of your own creators is open to briefs right now.");
});

test("over budget names the price, and the budget suggested really finds them", () => {
  const profiles = [creator("a", { short_video: 30_000 }), creator("b", { short_video: 20_000 })];
  const gap = matchGap(CAMPAIGN, profiles);
  assert.equal(gap.kind, "over_budget");
  assert.equal(gap.creators, 2);
  assert.match(say(profiles), /^2 creators could make this, but the lowest price is \$\d+ and your budget is \$500\.$/);
  assert.equal(matchGap({ ...CAMPAIGN, ceiling_cents: gap.suggested_budget_cents }, profiles).kind, "fits_now");
});

test("a missing rate names the kind of work; a wrong niche never rules anyone out", () => {
  assert.equal(say([creator("a", { photo: 10_000 })]), "None of the creators open to briefs offers short video work yet, and this brief needs it.");
  assert.equal(matchGap(CAMPAIGN, [creator("a", { short_video: 10_000 })]).kind, "fits_now");
  assert.match(say([creator("a", { short_video: 10_000 })], { exclude: ["a"] }), /already asked/);
});

test("the budget can be changed while nobody is found, and a creator opening to briefs starts a new look", () => {
  const manage = read("lib/campaigns/manage.ts");
  assert.match(manage, /campaign\.status === "matching" && campaign\.status_detail === "no_candidates" && body\.budget_cents !== undefined/);
  assert.match(read("app/api/creator/campaign-profile/route.ts"), /if \(open\) after\(\(\) => lookAgainFor\(caller\.userId\)/);
  const page = read("app/campaigns/[id]/page.tsx");
  assert.match(page, /Make it with your own agent/);
  assert.doesNotMatch(page + read("lib/campaigns/agents.ts"), /wider niches find more/);
});
