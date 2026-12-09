// A campaign's thread (Charles 2026-12-04: "how do team members communicate with each other", "There has to
// utmost coordination between all parties"): the team, the creator, the client's notes and the agents in one place.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const thread = await import(new URL("../lib/campaigns/threadRules.ts", import.meta.url).href);
const team = await import(new URL("../lib/enterprise/teamRules.ts", import.meta.url).href);
const home = await import(new URL("../lib/enterprise/homeRules.ts", import.meta.url).href);

const root = new URL("..", import.meta.url).pathname;
const read = (path: string) => readFileSync(join(root, path), "utf8");

const MATES = [
  { id: "u1", name: "Ada Lovelace", role: "Owner" },
  { id: "u2", name: "Ada", role: "Producer" },
  { id: "u3", name: "Grace Hopper", role: "Reviewer" },
];

test("@mentions: full names win over shorter ones, each person once, case and punctuation don't matter", () => {
  assert.deepEqual(thread.findMentions("@Ada Lovelace can you check?", MATES), ["u1"]);
  assert.deepEqual(thread.findMentions("@ada, and @grace hopper.", MATES).sort(), ["u2", "u3"]);
  assert.deepEqual(thread.findMentions("@Ada Lovelace and @Ada Lovelace again", MATES), ["u1"]);
  assert.deepEqual(thread.findMentions("email ada@example.com", MATES), []);
  assert.deepEqual(thread.findMentions("@Adam is not Ada", MATES), []);
});

test("the mention picker: what's being typed, who matches, and the name put in its place", () => {
  assert.deepEqual(thread.mentionQuery("Hi @gr", 6), { query: "gr", start: 3 });
  assert.equal(thread.mentionQuery("no mention here", 15), null);
  assert.deepEqual(thread.mentionMatches("hop", MATES).map((m: { id: string }) => m.id), ["u3"]);
  assert.deepEqual(thread.mentionMatches("", MATES, "u1").map((m: { id: string }) => m.id), ["u2", "u3"]);
  assert.deepEqual(thread.insertMention("Hi @gr", 3, 6, "Grace Hopper"), { text: "Hi @Grace Hopper ", cursor: 17 });
});

test("who may post: everyone but viewers; messages are trimmed and capped", () => {
  assert.equal(thread.canPost("owner"), true);
  assert.equal(thread.canPost("producer"), true);
  assert.equal(thread.canPost("reviewer"), true);
  assert.equal(thread.canPost("viewer"), false);
  assert.equal(thread.cleanMessage("   "), null);
  assert.equal(thread.cleanMessage("a\r\n\n\n\nb"), "a\n\nb");
  assert.equal(thread.cleanMessage("x".repeat(5000)).length, thread.MESSAGE_MAX);
});

test("a message to the team only stays off the creator's side", () => {
  assert.equal(thread.AUDIENCE_VISIBILITY.team, "brand");
  assert.equal(thread.AUDIENCE_VISIBILITY.creator, "both");
  const row = { id: 1, actor: "brand", actor_label: "Ada", kind: "message", message: "hi", visible_to: "brand", data: { author_id: "u2", role_label: "Producer", mentions: ["u3"] }, created_at: "2026-12-04T10:00:00Z" };
  const mine = thread.eventEntry(row, "u2", "brand");
  assert.equal(mine.mine, true);
  assert.equal(mine.audience, "team");
  assert.equal(mine.role, "Producer");
  const theirs = thread.eventEntry(row, "u3", "brand");
  assert.equal(theirs.mine, false);
  assert.equal(theirs.mentions_you, true);
  // The creator's own messages are theirs; the team reads as the brand's team.
  const creatorSide = thread.eventEntry({ ...row, visible_to: "both" }, "", "creator");
  assert.equal(creatorSide.role, "Brand team");
  assert.equal(thread.eventEntry({ ...row, actor: "creator", actor_label: "Maya", data: { author_id: "c1" } }, "", "creator").mine, true);
  // An agent's move is a move, not a message.
  assert.equal(thread.eventEntry({ ...row, actor: "agent", kind: "brief_ready", actor_label: "Brief agent" }, "u2", "brand").kind, "move");
});

test("the client's notes and the approval steps read in the same thread, oldest first", () => {
  const client = thread.clientEntry({ id: "f1", kind: "changes_requested", name: "Sam (Acme)", body: "Brighter please", file_title: "Reel 1", created_at: "2026-12-04T11:00:00Z" });
  assert.equal(client.badge, "Asked for changes");
  assert.equal(client.text, 'On "Reel 1": Brighter please');
  const approval = thread.approvalEntry({ id: 9, decision: "approved", actor_id: "u3", actor_label: "Grace", note: null, step_name: "Legal", title: "Spring set", created_at: "2026-12-04T09:00:00Z" }, "u3");
  assert.equal(approval.mine, true);
  assert.equal(approval.text, "Spring set (Legal)");
  const merged = thread.mergeThread([client, approval]);
  assert.deepEqual(merged.map((e: { id: string }) => e.id), ["a9", "cf1"]);
});

test("reviewers and viewers open campaigns and read threads; reviewers post; nobody limited to some clients does", () => {
  assert.equal(team.canUseWorkspace("viewer", false, "read"), true);
  assert.equal(team.canUseWorkspace("viewer", false, "comment"), false);
  assert.equal(team.canUseWorkspace("reviewer", false, "comment"), true);
  assert.equal(team.canUseWorkspace("reviewer", false, "create"), false);
  assert.equal(team.canUseWorkspace("producer", false, "create"), true);
  assert.equal(team.canUseWorkspace("producer", true, "read"), false);
});

test("which campaign requests a teammate makes: reading, posting in a thread, or changing things", async () => {
  const src = read("lib/campaigns/http.ts");
  assert.match(src, /campaignsAccess\(req\.method, pathname\)/);
  // The pure part, without loading the server modules.
  const THREAD = /^\/api\/campaigns\/[^/]+\/thread$/;
  assert.ok(THREAD.test("/api/campaigns/abc/thread"));
  assert.match(src, /reading \? "read" : "comment"/);
  assert.match(read("app/api/campaigns/[id]/route.ts"), /can_edit: can\(caller\.role, "edit"\)/);
});

test("the to-do list: an unanswered @mention, and a creator waiting for a reply", () => {
  const NOW = Date.parse("2026-12-04T12:00:00Z");
  const OWNER = home.homePermissions("owner");
  const note = (over: Record<string, unknown>) => ({
    id: "n",
    campaign_id: "c1",
    campaign_name: "Spring",
    from: "team",
    author_id: "u2",
    author: "Ada",
    text: "Can you check the hook?",
    mentions: [],
    team_only: true,
    at: "2026-12-04T10:00:00Z",
    ...over,
  });
  const mention = home.threadToDos([note({ mentions: ["u1"] })], "u1", OWNER, NOW);
  assert.equal(mention.length, 1);
  assert.equal(mention[0].item.title, "Ada mentioned you");
  assert.equal(mention[0].item.href, "/campaigns/c1#thread");
  // Answered since: off the list.
  assert.equal(home.threadToDos([note({ mentions: ["u1"] }), note({ id: "m2", author_id: "u1", at: "2026-12-04T11:00:00Z" })], "u1", OWNER, NOW).length, 0);
  // Older than a week: off the list.
  assert.equal(home.threadToDos([note({ mentions: ["u1"], at: "2026-11-20T10:00:00Z" })], "u1", OWNER, NOW).length, 0);
  // The creator wrote last: whoever runs campaigns sees it; a reviewer doesn't.
  const creator = [note({ from: "creator", author: "Maya", author_id: "c9", at: "2026-12-04T11:30:00Z" })];
  assert.equal(home.threadToDos(creator, "u1", OWNER, NOW)[0].item.title, "Maya is waiting for a reply");
  assert.equal(home.threadToDos(creator, "u3", home.homePermissions("reviewer"), NOW).length, 0);
  // Viewers act on nothing.
  assert.equal(home.threadToDos([note({ mentions: ["u4"] })], "u4", home.homePermissions("viewer"), NOW).length, 0);
  // On the list, after the dated campaigns and before approvals.
  const items = home.needsYou([], [{ id: "a1", title: "Set", client_name: null, campaign_name: null, step_name: null, files: 1, updated_at: "2026-12-01T00:00:00Z" }], OWNER, NOW, { notes: [note({ mentions: ["u1"] })], viewerId: "u1" });
  assert.deepEqual(items.map((i: { kind: string }) => i.kind), ["message", "approval"]);
});

test("the campaign page and the creator's job page carry the thread; the home shows the latest messages", () => {
  const brand = read("app/campaigns/[id]/page.tsx");
  assert.match(brand, /<CampaignThread campaignId=\{campaign\.id\} \/>/);
  assert.doesNotMatch(brand, /<ActivityFeed/);
  assert.match(brand, /disabled=\{!canEdit\}/);
  const creator = read("app/creator/jobs/[id]/page.tsx");
  assert.match(creator, /<CreatorThread/);
  assert.match(read("app/api/creator/jobs/[id]/route.ts"), /case "message":/);
  const page = read("app/agency/page.tsx");
  assert.ok(page.indexOf("<CampaignProgress") < page.indexOf("<TeamMessages") && page.indexOf("<TeamMessages") < page.indexOf("<AgentsAtWork"));
  // Mentions notify by email too; messages to the creator reach them.
  const server = read("lib/campaigns/thread.ts");
  assert.match(server, /mentions\.map\(\(id\) => notifyPerson\(id, mentionNotice/);
  assert.match(server, /audience === "creator" && campaign\.creator_id/);
});
