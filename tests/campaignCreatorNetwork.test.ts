// Charles 2026-11-17 (approved 2026-11-18): brands and agencies pick their own creators — a
// directory to search, invites by name, creators whose approved work earns them the top of the
// shortlist, and a team of trusted creators ("My creators") a campaign can go to first, or only.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const matching = await import(new URL("../lib/campaigns/matching.ts", import.meta.url).href);
const dir = await import(new URL("../lib/campaigns/directoryRules.ts", import.meta.url).href);
const { DEFAULT_RIGHTS, normalizePlan, NICHES, PLATFORMS } = await import(new URL("../lib/campaigns/catalog.ts", import.meta.url).href);

const CAMPAIGN = {
  niches: ["skincare"],
  plan: normalizePlan([{ format: "instagram_reel", quantity: 1 }]),
  rights: DEFAULT_RIGHTS,
  ceiling_cents: 50_000,
  due_date: null,
  today: new Date("2026-11-18T12:00:00Z"),
};

function creator(id: string, overrides: Record<string, unknown> = {}) {
  return {
    user_id: id,
    niches: ["skincare"],
    platforms: ["instagram"],
    formats: ["video"],
    rates: { short_video: 30_000 },
    minimum_cents: 0,
    flexibility_percent: 10,
    turnaround_days: 7,
    agent_can_accept: true,
    completed_campaigns: 0,
    on_time_campaigns: 0,
    portfolio_count: 3,
    ...overrides,
  };
}

// A strong stranger, a weaker team member, a weaker creator the brand approved before.
const STAR = creator("star", { completed_campaigns: 20, on_time_campaigns: 20, rating_count: 12, rating_average: 4.9 });
const MATE = creator("mate", { niches: ["fashion"] });
const PAST = creator("past", { niches: ["fashion"], portfolio_count: 0 });
const OTHER = creator("other");
const PRICEY = creator("pricey", { rates: { short_video: 400_000 } });
const NO_REELS = creator("noreels", { rates: { photo: 10_000 } });
const ALL = [STAR, MATE, PAST, OTHER, PRICEY, NO_REELS];
const trust = (extra: Record<string, unknown> = {}) => ({
  team: ["mate"],
  workedWith: new Map([["past", { campaigns: 2, last_campaign: "Summer glow" }]]),
  ...extra,
});
const ids = (shortlist: { picks: Array<{ user_id: string }> }) => shortlist.picks.map((row) => row.user_id);

test("every creator: the brand's own creators and creators it approved come first, then the best fit", () => {
  assert.ok(matching.scoreCandidate(CAMPAIGN, STAR).score > matching.scoreCandidate(CAMPAIGN, MATE).score, "the stranger fits better");
  const shortlist = matching.pickShortlist(CAMPAIGN, ALL, { trust: trust() });
  assert.deepEqual(ids(shortlist), ["mate", "past", "star"]);
  assert.equal(shortlist.widened, false);
  const [mate, past] = shortlist.picks;
  assert.equal(mate.facts.on_team, true);
  assert.deepEqual(past.facts.worked_with, { campaigns: 2, last_campaign: "Summer glow" });
  assert.equal(past.facts.invited, false);
  // Without any trust, nothing changes from before.
  assert.deepEqual(ids(matching.pickShortlist(CAMPAIGN, ALL)), ids({ picks: matching.rankCandidates(CAMPAIGN, ALL) }));
});

test("an invited creator goes on the shortlist first, even well over the budget; one who can't be priced is told why", () => {
  assert.equal(matching.scoreCandidate(CAMPAIGN, PRICEY).eligible, false, "too pricey for the agent to shortlist");
  const shortlist = matching.pickShortlist(CAMPAIGN, ALL, { trust: trust({ invited: ["pricey", "noreels", "ghost"] }) });
  assert.deepEqual(ids(shortlist), ["pricey", "mate", "past"], "invites first, then the rest of the three");
  assert.equal(shortlist.picks[0].facts.invited, true);
  assert.equal(shortlist.picks[0].facts.within_budget, "over");
  assert.deepEqual(
    shortlist.skipped.map((row: { user_id: string; missing?: string[] }) => [row.user_id, row.missing ?? null]),
    [["noreels", ["short_video"]], ["ghost", null]],
  );
  // Asked before (declined, expired…): never again, invited or not.
  assert.deepEqual(ids(matching.pickShortlist(CAMPAIGN, ALL, { exclude: ["pricey"], trust: trust({ invited: ["pricey"] }) })), ["mate", "past", "star"]);
  // A direct invite after the brief is approved: only that creator.
  assert.deepEqual(ids(matching.pickShortlist(CAMPAIGN, [PRICEY], { trust: { invited: ["pricey"] }, limit: 0 })), ["pricey"]);
});

test("my creators first: only the team while any of them fits, then every creator; only my creators: never anyone else", () => {
  assert.deepEqual(ids(matching.pickShortlist(CAMPAIGN, ALL, { pool: "team_first", trust: trust() })), ["mate"], "not topped up with others");
  const after = matching.pickShortlist(CAMPAIGN, ALL, { pool: "team_first", trust: trust(), exclude: ["mate"] });
  assert.equal(after.widened, true);
  assert.deepEqual(ids(after), ["past", "star", "other"]);
  assert.deepEqual(ids(matching.pickShortlist(CAMPAIGN, ALL, { pool: "team_only", trust: trust() })), ["mate"]);
  const none = matching.pickShortlist(CAMPAIGN, ALL, { pool: "team_only", trust: trust(), exclude: ["mate"] });
  assert.deepEqual(ids(none), []);
  assert.equal(none.widened, false);
  // An invite still goes through on a team-only campaign.
  assert.deepEqual(ids(matching.pickShortlist(CAMPAIGN, ALL, { pool: "team_only", trust: trust({ invited: ["other"] }) })), ["other", "mate"]);

  assert.equal(matching.normalizePool(undefined), "everyone", "campaigns before 20261125");
  assert.equal(matching.normalizePool("team_first"), "team_first");
  assert.equal(matching.isCreatorPool("friends"), false);
  assert.deepEqual(Object.keys(matching.CREATOR_POOLS), ["everyone", "team_first", "team_only"]);
});

test("the brand sees why its own choice put a creator there, first", () => {
  const labels = { niche: (key: string) => NICHES[key] ?? key, platform: (key: string) => PLATFORMS[key]?.label ?? key };
  const [pricey, mate, past] = matching.pickShortlist(CAMPAIGN, ALL, { trust: trust({ invited: ["pricey"] }) }).picks;
  assert.equal(matching.factReasons(pricey.facts, labels)[0], "You invited them");
  assert.equal(matching.factReasons(mate.facts, labels)[0], "One of your creators");
  assert.equal(matching.factReasons(past.facts, labels)[0], "You approved their work on Summer glow and 1 more");
  assert.deepEqual(matching.trustReasons(matching.scoreCandidate(CAMPAIGN, STAR).facts), []);
});

test("approved and satisfactory: delivered work, and the latest review of them 4+ stars and would hire again", () => {
  const work = (creator_id: string, campaign_name: string, finished_at: string, review: unknown = null) => ({ creator_id, campaign_name, finished_at, review });
  const map = dir.workedWithFrom([
    work("quiet", "Launch", "2026-10-01"),
    work("happy", "Spring", "2026-09-01", { overall: 4, would_hire_again: true }),
    work("happy", "Summer", "2026-10-01", { overall: 5, would_hire_again: true }),
    work("soured", "Spring", "2026-09-01", { overall: 5, would_hire_again: true }),
    work("soured", "Summer", "2026-10-01", { overall: 3, would_hire_again: true }),
    work("never", "Spring", "2026-09-01", { overall: 5, would_hire_again: false }),
    work("mixed", "Spring", "2026-09-01", { overall: 2, would_hire_again: false }),
    work("mixed", "Summer", "2026-10-01", { overall: 5, would_hire_again: true }),
  ]);
  assert.deepEqual(map.get("quiet"), { campaigns: 1, last_campaign: "Launch" }, "no review: no complaint");
  assert.deepEqual(map.get("happy"), { campaigns: 2, last_campaign: "Summer" });
  assert.equal(map.has("soured"), false, "the latest review counts");
  assert.equal(map.has("never"), false);
  assert.deepEqual(map.get("mixed"), { campaigns: 1, last_campaign: "Summer" }, "won back");
});

test("the directory filters: niche, platform, what they make, budget, level, rating, turnaround, search", () => {
  const f = dir.parseDirectoryFilters(
    new URLSearchParams("niche=skincare&platform=instagram&makes=short_video&budget=350&level=rising&rating=4.5&turnaround=7&sort=rating&q=%20glow%20"),
  );
  assert.deepEqual(f, {
    q: "glow",
    niche: "skincare",
    platform: "instagram",
    makes: "short_video",
    budget_cents: 35_000,
    level: "rising",
    min_rating: 4.5,
    max_turnaround: 7,
    sort: "rating",
  });
  const none = dir.parseDirectoryFilters(new URLSearchParams("niche=crypto&platform=myspace&makes=nft&budget=-5&level=god&sort=random"));
  assert.deepEqual(
    [none.niche, none.platform, none.makes, none.budget_cents, none.level, none.sort],
    [null, null, null, null, null, "best"],
  );

  const any = dir.parseDirectoryFilters(new URLSearchParams(""));
  const entry = (overrides: Record<string, unknown> = {}) => ({ ...creator("c"), headline: "Glow-up skincare reels", ...overrides });
  assert.equal(dir.matchesDirectory(entry(), any), true);
  const only = (query: string) => dir.parseDirectoryFilters(new URLSearchParams(query));
  assert.equal(dir.matchesDirectory(entry(), only("niche=fitness")), false);
  assert.equal(dir.matchesDirectory(entry(), only("platform=tiktok")), false);
  assert.equal(dir.matchesDirectory(entry(), only("makes=photo")), false);
  assert.equal(dir.matchesDirectory(entry(), only("turnaround=3")), false);
  assert.equal(dir.matchesDirectory(entry(), only("rating=4")), false, "no reviews yet");
  assert.equal(dir.matchesDirectory(entry({ rating_count: 3, rating_average: 4.6 }), only("rating=4.5")), true);
  assert.equal(dir.matchesDirectory(entry(), only("level=rising")), false, "new");
  assert.equal(dir.matchesDirectory(entry({ completed_campaigns: 1, on_time_campaigns: 1 }), only("level=rising")), true);
  // Search: the headline, or a name found on profiles.
  assert.equal(dir.matchesDirectory(entry(), only("q=GLOW")), true);
  assert.equal(dir.matchesDirectory(entry(), only("q=Ada")), false);
  assert.equal(dir.matchesDirectory(entry(), only("q=Ada"), new Set(["c"])), true);
});

test("the budget filter uses their full price for one piece, never the lowest their agent may agree", () => {
  const terms = creator("c");
  const ask = dir.onePiecePrice(terms, "short_video");
  assert.ok(ask > 0);
  assert.equal(dir.fitsBudget(terms, "short_video", ask), true);
  assert.equal(dir.fitsBudget(terms, "short_video", ask - 100), false, "their floor would fit; the filter doesn't reveal it");
  assert.equal(dir.fitsBudget(terms, null, ask), true, "anything they make");
  assert.equal(dir.fitsBudget(terms, "photo", 1_000_000), false, "they don't make photos");
  // The directory never hands out rates: the cards come from creatorCards, as on a shortlist.
  const network = read("../lib/campaigns/creatorNetwork.ts");
  assert.match(network, /const cards = await creatorCards\(page\.map\(\(entry\) => entry\.user_id\)\);/);
  assert.doesNotMatch(network, /rates:\s*card|floor_cents|minimum_cents:\s*card/);
});

test("the directory sorts the brand's own creators first, then level and reviews", () => {
  const rows = [
    { ...creator("a"), headline: null, completed_campaigns: 20, on_time_campaigns: 20, rating_count: 12, rating_average: 4.9, hire_again_count: 12 },
    { ...creator("b"), headline: null },
    { ...creator("c"), headline: null, completed_campaigns: 2, on_time_campaigns: 2 },
  ];
  assert.deepEqual(dir.sortDirectory(rows, "best", (id: string) => id === "b").map((row: { user_id: string }) => row.user_id), ["b", "a", "c"]);
  assert.deepEqual(dir.sortDirectory(rows, "campaigns", () => false).map((row: { user_id: string }) => row.user_id), ["a", "c", "b"]);
});

test("invite ids: real ids, once each, never the brand itself, at most 10", () => {
  const isId = (value: unknown) => typeof value === "string" && /^[0-9a-f-]{36}$/.test(value);
  const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
  assert.deepEqual(dir.inviteIdsFrom([id(1), id(1), "nope", id(2), id(9)], id(9), isId), [id(1), id(2)]);
  assert.equal(dir.inviteIdsFrom(Array.from({ length: 15 }, (_, n) => id(n + 1)), id(0), isId).length, dir.INVITES_MAX);
  assert.deepEqual(dir.inviteIdsFrom("x", id(0), isId), []);
});

test("wiring: the matching agent, invites, the team, the directory and the pages", () => {
  const migration = read("../supabase/migrations/20261125_campaign_creator_network.sql");
  assert.match(migration, /create table if not exists public\.campaign_team_members/);
  assert.match(migration, /constraint campaign_team_members_owner_creator_key unique \(owner_id, creator_id\)/);
  assert.match(migration, /check \(creator_pool in \('everyone', 'team_first', 'team_only'\)\)/);
  assert.match(migration, /add column if not exists invited_creator_ids uuid\[\] not null default '\{\}'/);
  assert.match(read("../supabase/rollbacks/20261125_campaign_creator_network_rollback.sql"), /drop table if exists public\.campaign_team_members/);

  const agents = read("../lib/campaigns/agents.ts");
  assert.match(agents, /pickShortlist\(matchCampaignOf\(campaign, today\), candidates, \{/);
  assert.match(agents, /loadTrust\(campaign\.owner_id\),\n  \]\);/);
  // Waiting invites are cleared only once the shortlist is saved, and invites made meanwhile are kept.
  assert.ok(agents.lastIndexOf("await clearInvites();\n") > agents.indexOf('upsert(rows, { onConflict: "campaign_id,creator_id" })'));
  assert.match(agents, /const rows = built\.filter\(\(row\) => !quotedNow\.has\(row\.creator_id\)\);/);
  assert.match(agents, /export async function inviteCreator\(/);
  assert.match(agents, /if \(BRIEF_STAGES\.includes\(campaign\.status\)\) \{/);

  assert.match(read("../app/api/campaigns/[id]/invite/route.ts"), /inviteCreator\(campaign, creatorId\)/);
  assert.match(read("../app/api/campaigns/creators/route.ts"), /params\.get\("view"\) === "team"/);
  const team = read("../app/api/campaigns/team/route.ts");
  for (const verb of ["GET", "POST", "DELETE"]) assert.match(team, new RegExp(`export async function ${verb}\\(`));
  assert.match(read("../app/api/campaigns/creators/[creatorId]/route.ts"), /viewerTrust\(caller\.userId, creatorId\)/);

  const manage = read("../lib/campaigns/manage.ts");
  assert.match(manage, /\.\.\.\(pool !== "everyone" \? \{ creator_pool: pool \} : \{\}\),/, "a campaign can still be made before the migration");
  assert.match(manage, /if \(!beforeHire\) throw new CampaignActionError\("Who the campaign is shortlisted from/);

  assert.match(read("../app/campaigns/layout.tsx"), /\{ href: "\/campaigns\/creators", label: "Find creators" \}/);
  const form = read("../app/campaigns/new/page.tsx");
  assert.match(form, /creator_pool: pool,\n\s+\.\.\.\(invite \? \{ invite_creator_ids: \[invite\.id\] \} : \{\}\),/);
  assert.match(form, /<Suspense>\n\s+<NewCampaignForm \/>/, "useSearchParams needs a Suspense boundary to build");
  const page = read("../app/campaigns/[id]/page.tsx");
  assert.match(page, /postJson\(`\/api\/campaigns\/\$\{id\}`, \{ creator_pool: e\.target\.value \}, "PATCH"\)/);
  assert.match(page, /<TrustPills invited=\{quote\.trust\.invited\}/);
  const directory = read("../app/campaigns/creators/page.tsx");
  assert.match(directory, /<InviteMenu creatorId=\{card\.id\}/);
  assert.match(directory, /<TeamButton creatorId=\{card\.id\}/);
});
