// The paid one-month pilot (Charles 2026-12-04: Enterprise Budget $1,500, Standard $2,500, Pro $5,000, "full
// access based on the payment tier they choose for the pilot"). Paid by card; the workspace switches on for 30
// days with the tier's seats and credits; what a tier doesn't include says so; after the month it's read-only.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const rules = await import(new URL("../lib/enterprise/pilotRules.ts", import.meta.url).href);

const root = new URL("..", import.meta.url).pathname;
const read = (path: string) => readFileSync(join(root, path), "utf8");
const NOW = Date.parse("2026-12-09T12:00:00Z");
const later = (days: number) => new Date(NOW + days * 86_400_000).toISOString();

test("three tiers at Charles's prices, each including the one below", () => {
  assert.deepEqual(rules.PILOT_TIERS.map((t: { priceUsd: number }) => t.priceUsd), [1500, 2500, 5000]);
  const [budget, standard, pro] = rules.PILOT_TIERS;
  assert.deepEqual(budget.features, { externalCreators: true, internalTeams: false, automation: false });
  assert.deepEqual(standard.features, { externalCreators: true, internalTeams: true, automation: false });
  assert.deepEqual(pro.features, { externalCreators: true, internalTeams: true, automation: true });
  assert.ok(budget.credits < standard.credits && standard.credits < pro.credits);
  assert.ok(budget.seats < standard.seats && standard.seats < pro.seats);
  assert.equal(rules.pilotEndsAt(new Date(NOW)).toISOString(), later(30));
});

test("what a tier doesn't include names the tier that does; sales-made accounts have everything", () => {
  assert.match(rules.pilotFeatureProblem({ pilot_tier: "budget" }, "in_house"), /comes with the Enterprise Standard pilot and up\. You're on Enterprise Budget/);
  assert.equal(rules.pilotFeatureProblem({ pilot_tier: "standard" }, "in_house"), null);
  assert.match(rules.pilotFeatureProblem({ pilot_tier: "standard" }, "localize"), /Enterprise Pro pilot/);
  assert.match(rules.pilotFeatureProblem({ pilot_tier: "standard" }, "agent_keys"), /Enterprise Pro pilot/);
  assert.equal(rules.pilotFeatureProblem({ pilot_tier: "pro" }, "localize"), null);
  assert.equal(rules.pilotFeatureProblem({ pilot_tier: null }, "localize"), null, "switched on by sales: no tier limits");
  assert.equal(rules.pilotFeatureProblem(null, "in_house"), null, "not a workspace at all: nothing here to limit");
});

test("the month ends: read-only after, with the date and the way on", () => {
  assert.equal(rules.pilotEnded({ pilot_tier: "pro", pilot_ends_at: later(1) }, NOW), false);
  assert.equal(rules.pilotEnded({ pilot_tier: "pro", pilot_ends_at: later(-1) }, NOW), true);
  assert.equal(rules.pilotEnded({ pilot_tier: null, pilot_ends_at: later(-1) }, NOW), false, "made permanent by sales");
  assert.match(rules.pilotEndedMessage("2027-01-08T12:00:00Z"), /^Your pilot ended on Jan 8, 2027\. Everything you made is here to open and download/);
  const status = rules.pilotStatus({ pilot_tier: "standard", pilot_ends_at: later(21.5) }, NOW);
  assert.deepEqual({ ...status, ends_at: undefined }, { tier: "standard", name: "Enterprise Standard", ends_at: undefined, days_left: 21, ended: false });
  assert.equal(rules.pilotStatus({ pilot_tier: null }, NOW), null);
});

test("who can start one: anyone without a live workspace; a pilot can follow an ended pilot", () => {
  assert.equal(rules.pilotStartProblem(null, NOW), null);
  assert.equal(rules.pilotStartProblem({ status: "suspended" }, NOW), null);
  assert.match(rules.pilotStartProblem({ status: "active", pilot_tier: null }, NOW), /already switched on/);
  assert.match(rules.pilotStartProblem({ status: "active", pilot_tier: "budget", pilot_ends_at: later(5) }, NOW), /already on a pilot until/);
  assert.equal(rules.pilotStartProblem({ status: "active", pilot_tier: "budget", pilot_ends_at: later(-1) }, NOW), null);
});

test("pilot credits are the month's: they expire with it, and never cut welcome credits short", () => {
  assert.equal(rules.pilotCreditExpiry(later(30), null), later(30));
  assert.equal(rules.pilotCreditExpiry(later(30), later(10)), later(30));
  assert.equal(rules.pilotCreditExpiry(later(30), later(40)), later(40));
});

test("paying switches it on once: checkout, the webhook and the return page share one claim", () => {
  const pilot = read("lib/enterprise/pilot.ts");
  assert.match(pilot, /unit_amount: tier\.priceUsd \* 100/, "the price is the tier's, set on the server");
  assert.match(pilot, /if \(session\.payment_status !== "paid"\)/);
  assert.match(pilot, /if \(forUser && forUser !== userId\) throw new PilotError\("This pilot was bought on another account\.", 403\);/);
  assert.match(pilot, /if \(claimError\.code === "23505"\)/, "the second path finds it claimed");
  assert.match(pilot, /seat_limit: tier\.seats,/);
  assert.match(pilot, /buckets\.bonusCredits \+ tier\.credits, expiry/);
  assert.match(pilot, /success_url: `\$\{baseUrl\}\/enterprise\/pilot\?session_id=\{CHECKOUT_SESSION_ID\}`/);
  const migration = read("supabase/migrations/20261209_enterprise_pilots.sql");
  assert.match(migration, /stripe_session_id text not null unique/);
  assert.match(migration, /check \(pilot_tier is null or pilot_tier in \('budget', 'standard', 'pro'\)\)/);
  const webhook = read("app/api/webhooks/stripe/route.ts");
  assert.match(webhook, /if \(session\.metadata\?\.kind === "enterprise_pilot"\) \{\n\s+const \{ fulfillPilot \} = await import\("@\/lib\/enterprise\/pilot"\);/);
});

test("the limits are enforced where the work happens", () => {
  const workspace = read("lib/enterprise/workspace.ts");
  assert.match(workspace, /if \(method === "GET" \|\| method === "HEAD"\) return null;\n\s+if \(!pilotEnded\(actor\.account, Date\.now\(\)\)\) return null;/);
  assert.match(workspace, /const policy = policyRefusal\(actor, user\.token\) \?\? pilotRefusal\(actor, req\.method\);/, "teammates in Campaigns and the Studio");
  const access = read("lib/agency/access.ts");
  assert.match(access, /const policy = policyRefusal\(actor, user\.token\) \?\? pilotRefusal\(actor, req\.method\);/, "every workspace route");
  assert.match(access, /return Boolean\(account\) && !pilotFeatureProblem\(account, "agent_keys"\) && !pilotEnded\(account, Date\.now\(\)\);/);
  assert.match(read("lib/campaigns/inHouse.ts"), /pilotFeatureProblem\(await loadAgencyAccount\(campaign\.owner_id\), "in_house"\)/);
  assert.match(read("app/api/agency/clients/[clientId]/localize/route.ts"), /pilotFeatureProblem\(auth\.account, "localize"\)/);
  assert.match(read("lib/campaigns/views.ts"), /in_house_offer: inHouseOpen \? \{ makers, problem: pilotFeatureProblem\(agency, "in_house"\) \} : null,/);
  // Granted by sales: the pilot's limits go.
  assert.match(read("app/api/admin/enterprise/route.ts"), /update\(\{ pilot_tier: null, pilot_started_at: null, pilot_ends_at: null \}\)/);
});

test("the pages: cards pay by card, the return page confirms, the home counts the days", () => {
  const sections = read("app/enterprise/_sections/Sections.tsx");
  assert.match(sections, /onClick=\{\(\) => onStart\(tier\.key\)\}/);
  assert.match(sections, /Or talk to us first/);
  const page = read("app/enterprise/page.tsx");
  assert.match(page, /usePilotCheckout\(\(tier\) => `\/enterprise\?pilot=\$\{tier\}#pilot`\)/, "signed out: sign in, back to the card");
  assert.match(read("app/components/enterprise/usePilotCheckout.ts"), /router\.push\(`\/login\?redirectTo=\$\{encodeURIComponent\(returnTo\(tier\)\)\}`\);/);
  assert.match(page, /const ended = pilotEnded\(account, Date\.now\(\)\);/, "an ended pilot isn't sent away from the plans");
  assert.match(read("app/enterprise/pilot/page.tsx"), /\/api\/enterprise\/pilot\?session_id=/);
  assert.match(read("app/agency/page.tsx"), /<PilotStrip account=\{account\} now=\{now\} \/>/);
});

test("the pricing page has business plans, as on Higgsfield: the same tiers, started the same way, compared side by side", () => {
  const pricing = read("app/pricing/page.tsx");
  assert.match(pricing, /const audience = searchParams\.get\("for"\) === "business" \? "business" : "personal";/);
  assert.match(pricing, /<BusinessPlans \/>/);
  const plans = read("app/pricing/BusinessPlans.tsx");
  assert.match(plans, /PILOT_TIERS\.map\(\(tier, index\) => \(\n\s+<TierCard/, "the cards are the pilot tiers, not a second price list");
  assert.match(plans, /usePilotCheckout\(\(tier\) => `\/pricing\?for=business&tier=\$\{tier\}`\)/);
  assert.match(plans, /index >= row\.from \?/, "the comparison is the cards' own lists");
  assert.match(read("app/enterprise/_sections/Sections.tsx"), /href="\/pricing\?for=business"/);
});
