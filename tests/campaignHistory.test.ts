// Campaign history and "Run it again" (Charles 2026-12-04: "Will there be campaign history. This will help ensure
// repeatability. Campaign history needs to be detailed and easy to access. May possibly reuse elements of past
// campaigns.").
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const rules = await import(new URL("../lib/campaigns/historyRules.ts", import.meta.url).href);

const root = new URL("..", import.meta.url).pathname;
const read = (path: string) => readFileSync(join(root, path), "utf8");

test("history is what's over: delivered, completed and cancelled", () => {
  for (const status of ["delivered", "completed", "cancelled"]) assert.equal(rules.isHistory(status), true, status);
  for (const status of ["drafting_brief", "brief_review", "matching", "in_production", "delivering"]) assert.equal(rules.isHistory(status), false, status);
});

test("results add up what the posts reported; a number no post reported stays unknown, not zero", () => {
  const results = rules.sumResults([
    { status: "posted", metrics: { views: 1200, likes: 80, comments: null } },
    { status: "posted", metrics: { views: 300, likes: 20, shares: 4 } },
    { status: "scheduled", metrics: null },
    { status: "posted", metrics: { views: -5, saves: Number.NaN } },
  ]);
  assert.deepEqual(results, { posted: 3, views: 1500, likes: 100, comments: null, shares: 4, saves: null });
  assert.deepEqual(rules.sumResults([]), { posted: 0, views: null, likes: null, comments: null, shares: null, saves: null });
});

test("the timeline keeps the dates that happened, in order, and names who started making it", () => {
  const dates = {
    created_at: "2026-11-01T10:00:00Z",
    brief_approved_at: "2026-11-02T10:00:00Z",
    hired_at: "2026-11-03T10:00:00Z",
    delivered_at: "2026-11-10T10:00:00Z",
    completed_at: null,
    cancelled_at: "not a date",
  };
  const rows = rules.timeline(dates, "creator");
  assert.deepEqual(rows.map((row: { key: string }) => row.key), ["created", "brief", "hired", "delivered"]);
  assert.equal(rows[2].label, "Creator hired");
  assert.equal(rules.timeline(dates, "agent")[2].label, "Agent started");
  assert.equal(rules.timeline(dates, "team")[2].label, "Handed to the team");
  assert.equal(rules.daysBetween(dates.created_at, dates.delivered_at), 9);
  assert.equal(rules.daysBetween(dates.created_at, "2026-11-01T22:00:00Z"), 0.5);
  assert.equal(rules.daysBetween(dates.created_at, null), null);
  assert.equal(rules.daysBetween(dates.delivered_at, dates.created_at), null, "never a negative span");
});

test("piece stats: versions, rounds of changes, what the check agent caught, first-time approvals", () => {
  const stats = rules.pieceStats([
    { status: "approved", revision_count: 0, versions: [{ review: "approved" }] },
    { status: "approved", revision_count: 1, versions: [{ review: "agent_changes_requested" }, { review: "changes_requested" }, { review: "approved" }] },
    { status: "in_production", revision_count: 0, versions: [] },
  ]);
  assert.deepEqual(stats, { total: 3, approved: 2, versions: 4, rounds: 1, caught: 1, first_time: 1 });
});

test("who made it, and the brand's people who took part, most active first", () => {
  assert.equal(rules.madeBy("creator", "Ada Lens", null), "Ada Lens");
  assert.equal(rules.madeBy("creator", null, null), "No creator hired");
  assert.equal(rules.madeBy("agent", null, null), "Your Remix Studio agent");
  assert.equal(rules.madeBy("team", null, "Dana"), "Dana, in-house");
  assert.equal(rules.madeBy("team", null, null), "Your team, in-house");
  const team = rules.teamInvolved([
    { actor: "brand", actor_label: "Sam" },
    { actor: "brand", actor_label: "Dana" },
    { actor: "brand", actor_label: "Dana" },
    { actor: "agent", actor_label: "Check agent" },
    { actor: "creator", actor_label: "Ada" },
    { actor: "brand", actor_label: null },
  ]);
  assert.deepEqual(team, ["Dana", "Sam"]);
});

test("Run it again offers the approved brief only, and the creator only when one made it", () => {
  const all = ["brief", "deliverables", "budget", "creator", "posting", "settings"];
  assert.deepEqual(rules.REUSE_KEYS, all);
  assert.deepEqual(rules.reusableParts({ brief_approved_at: "2026-11-02T10:00:00Z", has_brief: true, creator_id: "c1", production: "creator" }), all);
  const agentMade = rules.reusableParts({ brief_approved_at: "2026-11-02T10:00:00Z", has_brief: true, creator_id: null, production: "agent" });
  assert.equal(agentMade.includes("creator"), false);
  const neverApproved = rules.reusableParts({ brief_approved_at: null, has_brief: true, creator_id: "c1", production: "creator" });
  assert.equal(neverApproved.includes("brief"), false, "a cancelled draft isn't handed on as approved");
  assert.equal(rules.reusableParts({ brief_approved_at: null, has_brief: false, creator_id: "c1", production: "team" }).includes("creator"), false);
  assert.equal(rules.isReusePart("budget"), true);
  assert.equal(rules.isReusePart("toString"), false, "only the form's own parts");
  assert.equal(rules.isReusePart(3), false);
});

test("the new campaign's name counts up, and both feeds say how they're linked", () => {
  assert.equal(rules.againName("Summer launch"), "Summer launch (2)");
  assert.equal(rules.againName("Summer launch (2)"), "Summer launch (3)");
  assert.equal(rules.againName("  Spaces  "), "Spaces (2)");
  assert.ok(rules.againName("x".repeat(200)).length <= 120);
  const lines = rules.reuseMessages("Summer launch", "Summer launch (2)", ["brief", "creator"]);
  assert.equal(lines.past, "Ran again as Summer launch (2).");
  assert.equal(lines.next, "Started from Summer launch, reusing the approved brief, the same creator.");
  assert.equal(rules.reuseMessages("A", "A (2)", []).next, "Started from A.");
});

test("creating from a past campaign: checked to be the owner's, the brief skips the redraft, the feeds are linked", () => {
  const history = read("lib/campaigns/history.ts");
  assert.match(history, /const past = await loadOwnedCampaign\(ownerId, id\);/, "only the owner's own campaigns");
  assert.match(history, /return \{ past, parts: asked\.filter\(\(part\) => allowed\.includes\(part\)\) \};/, "only parts it can give");
  assert.match(history, /normalizeBrief\(\{ \.\.\.past\.brief, title: next\.name \}, briefContextFor\(next, brand\)\)/, "fitted to the new campaign");
  const manage = read("lib/campaigns/manage.ts");
  assert.match(manage, /status: reuseBrief \? "brief_review" : "drafting_brief",/);
  assert.match(manage, /\/\/ The past brief couldn't be read: the brief agent drafts one as usual\./);
  assert.match(manage, /if \(reuse\) await linkReuse\(reuse\.past, campaign, reuse\.parts\);/);
  assert.match(manage, /if \(campaign\.status === "drafting_brief"\) \{\n\s+await queueCampaignJob\(\{ kind: "campaign_brief"/, "no brief job when the brief came over");
  const route = read("app/api/campaigns/[id]/reuse/route.ts");
  assert.match(route, /reuseView\(/);
});

test("the pages: a History tab with filters, the record on a finished campaign, and the form's reuse choices", () => {
  const list = read("app/campaigns/page.tsx");
  assert.match(list, /tab=history/);
  assert.match(list, /\/campaigns\/new\?from=/);
  assert.match(list, /Run it again/);
  const record = read("app/campaigns/CampaignRecord.tsx");
  assert.match(record, /Run it again/);
  const detail = read("app/campaigns/[id]/page.tsx");
  assert.match(detail, /<CampaignRecord/);
  assert.match(detail, /Started from/);
  const form = read("app/campaigns/new/page.tsx");
  assert.match(form, /agencyFetch<ReuseView>\(`\/api\/campaigns\/\$\{fromParam\}\/reuse`\)/);
  assert.match(form, /reuse_from: reuse\.from\.id, reuse_parts: parts/);
  assert.match(form, /Running \$\{reuse\.from\.name\} again/);
  const views = read("lib/campaigns/views.ts");
  assert.match(views, /const finished = isHistory\(campaign\.status\) \|\| campaign\.status === "delivering";/);
  assert.match(views, /started_from: linked\("started_from"\)\[0\] \?\? null,/);
});
