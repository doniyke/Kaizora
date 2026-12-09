// The Enterprise home and the demo campaign (Charles 2026-11-30: "All I've seen is cards and forms… I had no
// confidence that the best creators for my brief would be found… or that there really was an agent to agent
// relationship… How could I easily set up a pilot or demo?").
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const home = await import(new URL("../lib/enterprise/homeRules.ts", import.meta.url).href);
const demo = await import(new URL("../lib/enterprise/demoCampaign.ts", import.meta.url).href);
const pricing = await import(new URL("../lib/campaigns/pricing.ts", import.meta.url).href);

const root = new URL("..", import.meta.url).pathname;
const read = (path: string) => readFileSync(join(root, path), "utf8");
const visible = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const NOON = Date.parse("2026-12-04T12:00:00");
const campaign = (over: Record<string, unknown> = {}) => ({
  id: "c1",
  name: "Summer",
  brand: "Acme",
  status: "matching",
  production: "creator",
  due_date: null,
  pieces: { total: 3, approved: 0, review: 0 },
  created_at: "2026-12-01T10:00:00Z",
  ...over,
});
const OWNER = home.homePermissions("owner");

test("milestones: done, current and next, and an agent in the creator's place for agent-made campaigns", () => {
  const states = (status: string, production = "creator") => home.milestones(status, production).map((m: { state: string }) => m.state);
  assert.deepEqual(states("brief_review"), ["current", "next", "next", "next", "next"]);
  assert.deepEqual(states("choosing"), ["done", "current", "next", "next", "next"]);
  assert.deepEqual(states("in_production"), ["done", "done", "current", "next", "next"]);
  assert.deepEqual(states("delivered"), ["done", "done", "done", "done", "current"]);
  assert.deepEqual(states("completed"), ["done", "done", "done", "done", "done"]);
  assert.equal(home.milestones("matching", "agent")[1].label, "Studio agent");
  assert.equal(home.milestones("matching")[1].label, "Creator");
});

test("the next move says whose it is: yours, an agent's or the creator's", () => {
  assert.deepEqual(home.nextMove(campaign({ status: "brief_review" })).who, "you");
  assert.deepEqual(home.nextMove(campaign({ status: "matching" })), {
    who: "agent",
    actor: "Matching agent",
    text: "is finding creators and agreeing prices with their agents.",
  });
  assert.equal(home.nextMove(campaign({ status: "matching", production: "agent" })).actor, "Remix Studio agent");
  assert.equal(home.nextMove(campaign({ status: "awaiting_creator" })).who, "creator");
  assert.equal(home.nextMove(campaign({ status: "in_production" })).who, "creator");
  // Pieces waiting for review put the move back with the brand.
  // Nobody fits: the brand should see why, not wait on an agent that has nobody to ask.
  const stuck = home.nextMove(campaign({ status: "matching", status_detail: "no_candidates" }));
  assert.equal(stuck.who, "you");
  assert.equal(stuck.cta, "See why");
  const review = home.nextMove(campaign({ status: "in_production", pieces: { total: 3, approved: 1, review: 2 } }));
  assert.equal(review.who, "you");
  assert.equal(review.cta, "Review 2 pieces");
});

test("needs you: by role, most urgent first, and nothing for viewers", () => {
  const campaigns = [
    campaign({ id: "later", name: "Later", status: "brief_review", due_date: "2026-12-20" }),
    campaign({ id: "nodate", name: "No date", status: "choosing" }),
    campaign({ id: "late", name: "Late", status: "awaiting_payment", due_date: "2026-12-01" }),
    campaign({ id: "agent", name: "Agent's", status: "matching", due_date: "2026-12-05" }),
    campaign({ id: "done", name: "Done", status: "completed", due_date: "2026-12-02" }),
  ];
  const approvals = [{ id: "a1", title: "Spring cutdowns", client_name: "Acme", campaign_name: null, step_name: "Legal", files: 4, updated_at: "2026-12-03T09:00:00Z" }];

  const owner = home.needsYou(campaigns, approvals, OWNER, NOON);
  assert.deepEqual(owner.map((i: { key: string }) => i.key), ["campaign:late", "campaign:later", "approval:a1", "campaign:nodate"]);
  assert.equal(owner[3].cta, "Pick a creator");
  assert.equal(owner[2].href, "/agency/approvals/a1");
  assert.match(owner[2].detail, /Acme · Step: Legal · 4 files/);

  // A producer runs campaigns but doesn't decide approvals; a reviewer decides approvals only; a viewer acts on nothing.
  assert.ok(home.needsYou(campaigns, approvals, home.homePermissions("producer"), NOON).every((i: { kind: string }) => i.kind === "campaign"));
  assert.deepEqual(home.needsYou(campaigns, approvals, home.homePermissions("reviewer"), NOON).map((i: { key: string }) => i.key), ["approval:a1"]);
  assert.deepEqual(home.needsYou(campaigns, approvals, home.homePermissions("viewer"), NOON), []);
});

test("due dates count calendar days in the viewer's time: today, tomorrow and overdue are right", () => {
  assert.equal(home.dueLabel("2026-12-04", NOON), "due today");
  assert.equal(home.dueLabel("2026-12-05", NOON), "due tomorrow");
  assert.equal(home.dueLabel("2026-12-10", NOON), "due in 6 days");
  // A few hours past the end of the due date is overdue, not "due today".
  assert.equal(home.dueLabel("2026-12-03", NOON), "overdue");
  assert.equal(home.dueLabel(null, NOON), null);
});

test("the headline counts campaigns and what needs you, and leaves out what a viewer can't act on", () => {
  assert.equal(home.headline(3, 2, OWNER), "3 campaigns running. 2 things on your to-do list.");
  assert.equal(home.headline(1, 0, OWNER), "1 campaign running. Your to-do list is clear.");
  assert.equal(home.headline(0, 1, OWNER), "No campaigns running yet. 1 thing on your to-do list.");
  assert.equal(home.headline(2, 0, home.homePermissions("viewer")), "2 campaigns running.");
  assert.match(home.agentsLine(14, 3), /^Your agents made 14 moves this week/);
  assert.equal(home.greeting(9), "Good morning");
  assert.equal(home.greeting(15), "Good afternoon");
  assert.equal(home.greeting(21), "Good evening");
});

test("a starter campaign: three short videos, due in three weeks; the old ?pilot=1 still opens it", () => {
  assert.equal(home.STARTER.name, "Starter campaign");
  assert.deepEqual(home.STARTER.quantities, { tiktok_video: 1, instagram_reel: 1, youtube_short: 1 });
  assert.equal(home.starterDueDate(Date.parse("2026-12-04T12:00:00Z")), "2026-12-25");
  const form = read("app/campaigns/new/page.tsx");
  assert.match(form, /const starter = searchParams\.get\("starter"\) === "1" \|\| searchParams\.get\("pilot"\) === "1";/);
  assert.match(form, /starter \? \{ \.\.\.STARTER\.quantities \} : \{\}/);
  assert.doesNotMatch(read("app/agency/_home/HomeSections.tsx"), /Start a pilot/, "\"pilot\" is the paid month now");
});

test("the demo runs the real matching and negotiation: the budget changes what the agents say", () => {
  const today = new Date("2026-12-04T10:00:00Z");
  const at = (cents: number) => demo.runDemo(cents, today);

  // The default budget shows every kind of answer: full price agreed, and a counter with the creator's lowest price.
  const run = at(demo.DEMO_BUDGET.default_cents);
  assert.equal(run.deals.length, 3, "three creators shortlisted");
  const statuses = run.deals.map((d: { outcome: { status: string } }) => d.outcome.status);
  assert.ok(statuses.includes("ready") && statuses.includes("over_budget"), statuses.join());
  const counter = run.deals.find((d: { outcome: { status: string } }) => d.outcome.status === "over_budget");
  assert.deepEqual(counter.messages.map((m: { from: string }) => m.from), ["brand_agent", "creator_agent", "brand_agent"]);
  assert.match(counter.messages[1].text, new RegExp(`lowest .* is \\$${(counter.price.floor_cents / 100).toLocaleString("en-US")}`));

  // The messages are the same plain messages a real campaign sends, with the step's own amounts.
  for (const deal of run.deals) {
    deal.messages.forEach((m: { text: string; amount_cents: number }, i: number) => {
      assert.equal(m.text, pricing.plainMessage(deal.outcome.steps[i], deal.price.ask_cents, { brand: demo.DEMO_BRAND, creator: deal.creator.name }, run.summary));
    });
  }

  // Shortlisted creators come first, with reasons; a creator with no short-video rate is never a fit.
  assert.ok(run.scores.slice(0, 3).every((s: { shortlisted: boolean }) => s.shortlisted));
  const photographer = run.scores.find((s: { creator: { name: string } }) => s.creator.name === "Ama Owusu");
  assert.equal(photographer.result.eligible, false);

  // Too small a budget: nobody to talk to. More money: everyone shortlisted agrees.
  assert.equal(at(demo.DEMO_BUDGET.min_cents).deals.length, 0);
  assert.ok(at(demo.DEMO_BUDGET.max_cents).deals.every((d: { outcome: { status: string } }) => d.outcome.status !== "over_budget"));
});

test("the demo page uses the real run, and names no models and no marketplace", () => {
  const page = read("app/enterprise/demo/page.tsx");
  assert.match(page, /runDemo\(budget, today\)/);
  assert.doesNotMatch(visible("app/enterprise/demo/page.tsx"), /Gemini|OpenAI|Anthropic|Claude|marketplace/i);
  // Prospects find it from the Enterprise page; customers from their home.
  assert.match(read("app/enterprise/page.tsx"), /href="\/enterprise\/demo"/);
  assert.match(read("app/agency/_home/HomeSections.tsx"), /DEMO_HREF = "\/enterprise\/demo"/);
});

test("the agents' plain messages live with the prices, and the matching agent still uses them", () => {
  assert.match(read("lib/campaigns/pricing.ts"), /export function plainMessage\(/);
  assert.match(read("lib/campaigns/agents.ts"), /plainMessage\(step, price\.ask_cents, input\.names, input\.summary\)/);
  assert.doesNotMatch(read("lib/campaigns/agents.ts"), /export function plainMessage\(/);
});

test("the home's data: role-based, from the workspace's own campaigns, and agent moves the brand may see", () => {
  assert.match(read("app/api/agency/home/route.ts"), /requireAgencyAccount\(req\)[\s\S]*homeView\(auth\.actor\)/);
  const view = read("lib/enterprise/home.ts");
  assert.match(view, /listOwnedCampaigns\(owner\)/);
  assert.match(view, /\.in\("visible_to", \["brand", "both"\]\)/);
  assert.match(view, /permissions\.approve \? listApprovals\(actor, \{ status: "in_review" \}\)/);
  // Setting up the workspace is for those who run it; viewers get no buttons to start things.
  assert.match(read("app/agency/page.tsx"), /data\.permissions\.manage && <GettingStarted/);
  const sections = read("app/agency/_home/HomeSections.tsx");
  assert.match(sections, /\{permissions\.edit && \(\s*<Link href="\/campaigns\/new"/);
  assert.match(sections, /if \(!permissions\.edit && !permissions\.approve\) return null;/);
});

test("the same move made again and again shows once, with how many times", () => {
  const move = (id: string, message: string, campaign_id = "c1") => ({ id, campaign_id, campaign_name: "Summer", actor: "Matching agent", message, at: "2026-12-03T17:49:06Z" });
  const out = home.collapseMoves([move("e3", "No creators fit"), move("e2", "Shortlisted 3"), move("e1", "No creators fit"), move("e0", "No creators fit", "c2")]);
  assert.deepEqual(out.map((m: { id: string; times: number }) => [m.id, m.times]), [["e3", 2], ["e2", 1], ["e0", 1]]);
});
