// A campaign made in-house by the brand's own team (Charles 2026-12-04: internal teams, and a way forward when
// no creator fits; the Enterprise page and the Standard pilot promise it). Same check agent and approvals as a
// creator's work; nobody is paid, nothing is watermarked, the work is the brand's for good.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const rules = await import(new URL("../lib/campaigns/inHouseRules.ts", import.meta.url).href);
const remix = await import(new URL("../lib/campaigns/remixRules.ts", import.meta.url).href);
const team = await import(new URL("../lib/enterprise/teamRules.ts", import.meta.url).href);
const home = await import(new URL("../lib/enterprise/homeRules.ts", import.meta.url).href);

const root = new URL("..", import.meta.url).pathname;
const read = (path: string) => readFileSync(join(root, path), "utf8");

test("who makes it: creator, agent or team; the brand's own work is the agent's or the team's", () => {
  assert.equal(remix.productionOf({ production: "team" }), "team");
  assert.equal(remix.productionOf({ production: "agent" }), "agent");
  assert.equal(remix.productionOf({ production: "anything" }), "creator");
  assert.equal(remix.productionOf({}), "creator");
  assert.equal(remix.brandMade({ production: "team" }), true);
  assert.equal(remix.brandMade({ production: "agent" }), true);
  assert.equal(remix.brandMade({ production: "creator" }), false);
});

test("handed over before a creator is asked, like the agent; each other stage says why not", () => {
  for (const status of ["brief_review", "matching", "choosing"]) assert.equal(rules.inHouseProblem(status), null);
  assert.match(rules.inHouseProblem("awaiting_creator"), /A creator has been asked/);
  assert.match(rules.inHouseProblem("awaiting_payment"), /A creator has been asked/);
  assert.match(rules.inHouseProblem("drafting_brief"), /brief agent/);
  assert.match(rules.inHouseProblem("in_production"), /before a creator is hired/);
});

test("who can make it and send its pieces: those who can edit, and the teammate it was handed to", () => {
  assert.deepEqual(["owner", "admin", "producer", "reviewer", "viewer"].map((r) => rules.canMake(r)), [true, true, true, false, false]);
  assert.equal(rules.maySendInHouse("dana", "producer", "dana"), true);
  assert.equal(rules.maySendInHouse("sam", "producer", "dana"), true, "a producer can cover for them");
  assert.equal(rules.maySendInHouse("rita", "reviewer", "dana"), false, "a reviewer reviews; they don't send");
  assert.equal(rules.maySendInHouse("vic", "viewer", "dana"), false);
});

test("the person asking comes first in the list; the feed says who handed it to whom", () => {
  const makers = [{ id: "o", name: "Owner", role: "Owner" }, { id: "d", name: "Dana", role: "Producer" }];
  assert.deepEqual(rules.makerChoices(makers, "d").map((m: { id: string }) => m.id), ["d", "o"]);
  assert.deepEqual(rules.makerChoices(makers, "x").map((m: { id: string }) => m.id), ["o", "d"]);
  assert.match(rules.handOffMessage("Dana", "Ada", false), /^Ada handed this campaign to Dana to make in-house\. No creator is hired and nobody is paid/);
  assert.equal(rules.handOffMessage("Sam", "Ada", true), "Ada handed the in-house work to Sam.");
});

test("reviewers decide on campaign pieces: a review is its own access level", () => {
  assert.equal(team.canUseWorkspace("reviewer", false, "review"), true);
  assert.equal(team.canUseWorkspace("producer", false, "review"), true);
  assert.equal(team.canUseWorkspace("viewer", false, "review"), false);
  assert.equal(team.canUseWorkspace("reviewer", false, "create"), false, "a reviewer still can't change the campaign");
  assert.equal(team.canUseWorkspace("reviewer", true, "review"), false, "client-limited members stay out, as elsewhere");
  const http = read("lib/campaigns/http.ts");
  assert.match(http, /const REVIEW_PATH = \/\^\\\/api\\\/campaigns\\\/\[\^\/\]\+\\\/submissions\\\/\[\^\/\]\+\$\/;/);
  assert.match(http, /if \(REVIEW_PATH\.test\(pathname\) && method === "POST"\) return "review";/);
});

test("the home page: the team where the creator would be, and their next move", () => {
  assert.equal(home.milestones("in_production", "team")[1].label, "In-house");
  const move = home.nextMove({ status: "in_production", status_detail: null, production: "team", pieces: { total: 3, approved: 1, review: 0 } });
  assert.deepEqual(move, { who: "team", text: "Your team is making the pieces in-house: 1 of 3 approved." });
  assert.equal(home.nextMove({ status: "delivering", production: "team", pieces: { total: 1, approved: 1, review: 0 } }).text, "is unlocking the original files.");
  const review = home.nextMove({ status: "in_production", production: "team", pieces: { total: 3, approved: 1, review: 2 } });
  assert.equal(review.who, "you", "pieces waiting for review are still the person's move");
});

test("wiring: the brand's own work has no watermark, no term on its rights, nobody paid, and the teammate hears every decision", () => {
  const deliveries = read("lib/campaigns/deliveries.ts");
  assert.match(deliveries, /const watermark = !brandMade\(campaign\);/);
  assert.match(deliveries, /: production === "team"\s+\? \{\s+userId: campaign\.maker_id \?\? campaign\.owner_id,/, "the check agent's send-back goes to the teammate");
  assert.match(deliveries, /title: `Changes requested: \$\{deliverable\.title\}`,\s+body: `\$\{cleanNotes\}\\n\\nUpload a new version on the campaign page\.`/);
  assert.match(deliveries, /if \(inHouseBy\) \{\s+await logEvent\(campaign\.id, \{\s+actor: "brand",\s+actorLabel: inHouseBy\.name,/);
  const release = read("lib/campaigns/release.ts");
  assert.match(release, /const termMonths = brandMade\(campaign\) \? 0 : campaign\.rights\.term_months;/);
  assert.match(release, /const agentMade = brandMade\(campaign\);\s+if \(!campaign\.creator_id && !agentMade\)/);
  assert.match(read("lib/campaigns/hiring.ts"), /if \(\(count \?\? 0\) > 0 && productionOf\(campaign\) === "creator"\)/, "the brand can stop its own work whenever it likes");
  assert.match(read("lib/campaigns/agents.ts"), /Your team is making this campaign in-house, so there's no creator to invite\./);
  assert.match(read("lib/campaigns/thread.ts"), /audience === "creator" && \(!campaign\.creator_id \|\| productionOf\(campaign\) !== "creator"\)/);
});

test("wiring: handing over checks the brief and the teammate, closes creator offers and tells them", () => {
  const inHouse = read("lib/campaigns/inHouse.ts");
  assert.match(inHouse, /const problem = inHouseProblem\(campaign\.status\);/);
  assert.match(inHouse, /if \(!briefIsComplete\(campaign\.brief\)\)/);
  assert.match(inHouse, /\(await makersOf\(campaign\.owner_id\)\)\.find\(\(person\) => person\.id === makerId\)/);
  assert.match(inHouse, /production: "team",\s+maker_id: maker\.id,/);
  assert.match(inHouse, /\.update\(\{ status: "not_chosen" \}\)/);
  assert.match(inHouse, /await tellMaker\(moved, maker\.id, byPersonId, byName\);/);
  assert.match(inHouse, /if \(!maySendInHouse\(personId, role, campaign\.maker_id\)\)/);
  assert.match(read("lib/campaigns/makers.ts"), /\.filter\(\(row\) => canMake\(row\.role\)\)/);
  const actions = read("app/api/campaigns/[id]/actions/route.ts");
  assert.match(actions, /"produce_in_house", "assign_maker"/);
  assert.match(read("app/api/campaigns/[id]/in-house/route.ts"), /case "upload_target":[\s\S]*case "submit_upload":/);
  const migration = read("supabase/migrations/20261205_campaign_in_house.sql");
  assert.match(migration, /add column if not exists maker_id uuid references public\.profiles\(id\) on delete set null;/);
  assert.match(migration, /check \(production in \('creator', 'agent', 'team'\)\);/);
});

test("the page: the team offered beside the agent and when no creator fits; uploads only for who may send", () => {
  const page = read("app/campaigns/[id]/page.tsx");
  assert.match(page, /\{canEdit && \(view\.agent_offer \|\| view\.in_house_offer\) && !foundNobody\(view\) && \(/);
  assert.match(page, /<WayForward title="Make it in-house"/);
  assert.match(page, /inHouse=\{inHouse && \(view\.you\?\.can_send \?\? false\)\}/);
  assert.match(page, /const reviewable = canReview && latest/);
  assert.match(read("app/api/campaigns/[id]/route.ts"), /can_send: productionOf\(campaign\) === "team" && maySendInHouse\(caller\.personId, caller\.role, campaign\.maker_id\)/);
});
