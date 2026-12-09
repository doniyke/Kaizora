// User journeys (Charles 2026-12-09: "What pages the users visit, how long they are there, what actions they take,
// where they go first, where they go next. average time users spend on each page… fine tune our sales funnel for
// individual creators and businesses alike."). First-party; nothing typed is kept; ids in addresses are masked.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const j = await import(new URL("../lib/analytics/journeyRules.ts", import.meta.url).href);
const root = new URL("..", import.meta.url).pathname;
const read = (path: string) => readFileSync(join(root, path), "utf8");

const NOW = Date.parse("2026-12-09T12:00:00Z");
const V1 = "11111111-1111-4111-8111-111111111111";
const S1 = "22222222-2222-4222-8222-222222222222";
const ID = "33333333-3333-4333-8333-333333333333";

test("addresses: ids, long numbers and tokens are masked, the query and hash dropped", () => {
  assert.equal(j.normalizePath("/campaigns/3f2c1a9e-1234-4abc-8def-0123456789ab/review?x=1#y"), "/campaigns/:id/review");
  assert.equal(j.normalizePath("/remix/987654"), "/remix/:id");
  assert.equal(j.normalizePath("/share/abcdefghijklmnopqrstuvwxyz012345"), "/share/:id");
  assert.equal(j.normalizePath("/pricing/"), "/pricing");
  assert.equal(j.normalizePath(""), "/");
  assert.equal(j.normalizePath("enterprise"), "/enterprise");
});

test("the admin and the API are never part of a journey", () => {
  assert.equal(j.isTracked("/superadmin/journeys"), false);
  assert.equal(j.isTracked("/api/journey"), false);
  assert.equal(j.isTracked("/superadmin"), false);
  assert.equal(j.isTracked("/superadminx"), true);
  assert.equal(j.isTracked("/enterprise"), true);
});

test("click labels: one line, capped, nothing that looks like an email or a number to keep", () => {
  assert.equal(j.clickLabel("  Start a \n pilot "), "Start a pilot");
  assert.equal(j.clickLabel("me@example.com"), null);
  assert.equal(j.clickLabel("Order 12345678"), "Order …");
  assert.equal(j.clickLabel(""), null);
  assert.ok(j.clickLabel("x".repeat(200)).length <= j.LABEL_MAX);
});

test("bots, devices and where a visit came from", () => {
  assert.equal(j.isBot("Mozilla/5.0 (compatible; Googlebot/2.1)"), true);
  assert.equal(j.isBot("Mozilla/5.0 HeadlessChrome/120"), true);
  assert.equal(j.isBot(null), true);
  assert.equal(j.isBot("Mozilla/5.0 (Macintosh) Safari/605"), false);
  assert.equal(j.deviceOf("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)"), "mobile");
  assert.equal(j.deviceOf("Mozilla/5.0 (iPad; CPU OS 17_0)"), "tablet");
  assert.equal(j.deviceOf("Mozilla/5.0 (Windows NT 10.0)"), "desktop");
  assert.equal(j.referrerHost("https://www.google.com/search?q=kaizora", "kaizora.ai"), "google.com");
  assert.equal(j.referrerHost("https://kaizora.ai/pricing", "kaizora.ai"), null, "our own pages aren't a source");
  assert.equal(j.referrerHost("not a url", "kaizora.ai"), null);
});

test("a batch is checked: bad ids, unknown types and the admin are dropped; times and sizes bounded", () => {
  assert.equal(j.cleanBatch(null, NOW), null);
  assert.equal(j.cleanBatch({ visitor: "x", session: S1, items: [] }, NOW), null);
  const batch = j.cleanBatch(
    {
      visitor: V1,
      session: S1,
      items: [
        { type: "view", id: ID, path: "/campaigns/3f2c1a9e-1234-4abc-8def-0123456789ab", seq: 2, from_path: "/", at: "2026-12-09T11:59:00Z", utm: { source: "x", email: "no" } },
        { type: "view", id: "not-an-id", path: "/" },
        { type: "view", id: ID, path: "/superadmin/users" },
        { type: "leave", id: ID, active_ms: 99 * 60 * 60_000, at: "1999-01-01T00:00:00Z" },
        { type: "event", name: "click", label: "Buy me@x.com", path: "/pricing", target: "/pricing?plan=pro", at: "2026-12-09T11:59:30Z" },
        { type: "event", name: "Bad Name!", path: "/" },
        { type: "something", path: "/" },
      ],
    },
    NOW,
  );
  assert.ok(batch);
  assert.equal(batch.items.length, 3);
  const [view, leave, event] = batch.items;
  assert.equal(view.path, "/campaigns/:id");
  assert.deepEqual(view.utm, { source: "x" }, "only source, medium and campaign");
  assert.equal(leave.active_ms, j.MAX_ACTIVE_MS, "a tab left open isn't hours of reading");
  assert.equal(leave.at, new Date(NOW).toISOString(), "a clock far off is recorded at the server's time");
  assert.equal(event.label, null, "a label with an email isn't kept");
  assert.equal(event.target, "/pricing");
  const many = j.cleanBatch({ visitor: V1, session: S1, items: Array.from({ length: 500 }, () => ({ type: "leave", id: ID, active_ms: 1 })) }, NOW);
  assert.equal(many.items.length, j.MAX_BATCH);
});

test("durations read as a person would say them", () => {
  assert.equal(j.duration(null), "—");
  assert.equal(j.duration(0), "—");
  assert.equal(j.duration(42_000), "42s");
  assert.equal(j.duration(83_000), "1m 23s");
  assert.equal(j.duration(2 * 3_600_000 + 5 * 60_000), "2h 5m");
});

// Three visits: a visitor who looks at pricing and leaves, a creator who signs up and buys, and a business owner
// who goes from the Enterprise page to the demo and starts a pilot.
const t = (min: number) => new Date(NOW + min * 60_000).toISOString();
const view = (session: string, visitor: string, user: string | null, seq: number, path: string, min: number, active: number | null, referrer: string | null = null) => ({
  session_id: session,
  visitor_id: visitor,
  user_id: user,
  path,
  from_path: null,
  seq,
  active_ms: active,
  entered_at: t(min),
  referrer_host: seq === 1 ? referrer : null,
  device: "desktop",
});
const event = (session: string, visitor: string, user: string | null, path: string, name: string, min: number, label: string | null = null) => ({
  session_id: session,
  visitor_id: visitor,
  user_id: user,
  path,
  name,
  label,
  at: t(min),
});
const VIEWS = [
  view("s-visitor", "v-visitor", null, 1, "/pricing", 0, 20_000, "google.com"),
  view("s-creator", "v-creator", null, 1, "/", 0, 30_000),
  view("s-creator", "v-creator", null, 2, "/pricing", 1, 60_000),
  view("s-creator", "v-creator", "u-creator", 3, "/remix", 3, 120_000),
  view("s-business", "v-business", "u-business", 1, "/enterprise", 0, 90_000, "linkedin.com"),
  view("s-business", "v-business", "u-business", 2, "/enterprise/demo", 2, 45_000),
];
const EVENTS = [
  event("s-creator", "v-creator", null, "/pricing", "click", 1.5, "Sign up"),
  event("s-creator", "v-creator", "u-creator", "/signup", "signup", 2),
  event("s-creator", "v-creator", "u-creator", "/remix", "credits_bought", 5),
  event("s-business", "v-business", "u-business", "/enterprise/demo", "pilot_checkout", 3, "standard"),
];
const BUSINESSES = new Set(["u-business"]);

test("who a visit belongs to: any signed-in moment counts, a workspace makes it a business", () => {
  assert.equal(j.audienceOf(new Set(), BUSINESSES), "visitors");
  assert.equal(j.audienceOf(new Set(["u-creator"]), BUSINESSES), "creators");
  assert.equal(j.audienceOf(new Set(["u-creator", "u-business"]), BUSINESSES), "businesses");
  const report = j.journeyReport(VIEWS, EVENTS, BUSINESSES, "creators");
  assert.equal(report.totals.sessions, 1, "the visit counts as a creator's, signed out pages included");
  assert.equal(report.totals.views, 3);
});

test("the report: where they start, where they go next, time on each page, what they do, where they came from", () => {
  const r = j.journeyReport(VIEWS, EVENTS, BUSINESSES, "all");
  assert.deepEqual(r.totals, { visitors: 3, sessions: 3, signed_in: 2, views: 6, pages_per_session: 2, avg_session_ms: Math.round((20_000 + 210_000 + 135_000) / 3) });
  const pricing = r.landing.find((l: { path: string }) => l.path === "/pricing");
  assert.equal(pricing.bounce_rate, 1, "a visit with one page left at once");
  assert.deepEqual(
    r.next.map((n: { from: string; to: string }) => `${n.from}>${n.to}`).sort(),
    ["/>/pricing", "/enterprise>/enterprise/demo", "/pricing>/remix"],
  );
  const pricingPage = r.pages.find((p: { path: string }) => p.path === "/pricing");
  assert.equal(pricingPage.views, 2);
  assert.equal(pricingPage.avg_active_ms, 40_000);
  assert.equal(pricingPage.exits, 1, "the visitor's last page");
  assert.ok(r.actions.some((a: { name: string; label: string }) => a.name === "click" && a.label === "Sign up"));
  assert.deepEqual(r.sources.map((s: { source: string }) => s.source).sort(), ["Direct", "google.com", "linkedin.com"]);
  assert.equal(r.journeys.length, 3);
  assert.deepEqual(r.journeys.find((x: { session_id: string }) => x.session_id === "s-creator").steps.map((s: { path: string }) => s.path), ["/", "/pricing", "/remix"]);
});

test("funnels count a step only after the one before it, for creators and businesses", () => {
  const r = j.journeyReport(VIEWS, EVENTS, BUSINESSES, "all");
  // Everyone visited ("/" is any page); the visitor who landed on /pricing saw pricing too; the business owner didn't.
  assert.deepEqual(r.funnels.creators.map((s: { reached: number }) => s.reached), [3, 2, 1, 1, 1]);
  assert.deepEqual(r.funnels.businesses.map((s: { reached: number }) => s.reached), [1, 1, 1, 0, 0]);
  // Out of order doesn't count: buying before signing up isn't the funnel.
  const out = j.funnel(j.FUNNELS.creators, [view("s", "v", null, 1, "/", 0, 1), view("s", "v", null, 2, "/pricing", 1, 1)], [
    event("s", "v", null, "/", "credits_bought", 0.5),
    event("s", "v", null, "/", "signup", 2),
  ]);
  assert.deepEqual(out.map((s: { reached: number }) => s.reached), [1, 1, 1, 0, 0]);
});

test("the tracker: first-party, respects Global Privacy Control, never reads what's typed; the admin sees the report", () => {
  const tracker = read("app/components/JourneyTracker.tsx");
  assert.match(tracker, /globalPrivacyControl/);
  assert.match(tracker, /fetch\("\/api\/journey"/);
  assert.doesNotMatch(tracker, /\.value\b|input\[|textarea|keydown|keyup|keypress/, "nothing typed");
  assert.match(tracker, /data-no-track/);
  assert.match(read("app/layout.tsx"), /<JourneyTracker \/>/);
  const route = read("app/api/journey/route.ts");
  assert.match(route, /isBot\(agent\)/);
  assert.match(route, /cleanBatch\(/);
  assert.match(route, /perAddress\.take\(address\)/, "an open endpoint, rate limited");
  assert.match(route, /\.eq\("visitor_id", batch\.visitor\)/, "a leave only updates the sender's own page");
  assert.match(read("app/api/admin/journeys/route.ts"), /requireSuperadmin\(req\)/);
  assert.match(read("app/components/adminNav.ts"), /href: "\/superadmin\/journeys"/);
  const migration = read("supabase/migrations/20261211_journey_analytics.sql");
  assert.match(migration, /alter table public\.journey_views enable row level security/);
  assert.match(migration, /alter table public\.journey_events enable row level security/);
  assert.doesNotMatch(migration, /create policy/, "server only");
});

test("the funnel steps are sent from where they happen", () => {
  assert.match(read("app/components/kaizora/AuthModal.tsx"), /trackEvent\("signup", "email"\)/);
  assert.match(read("app/(auth)/signup/page.tsx"), /trackEvent\("signup", "email"\)/);
  // Google and the other sign-in providers: a new account, back from the provider.
  assert.match(read("app/(auth)/callback/page.tsx"), /provider !== "email" && Date\.now\(\) - Date\.parse\(user\.created_at\) < 10 \* 60_000\) trackEvent\("signup", provider\)/);
  assert.match(read("app/components/enterprise/usePilotCheckout.ts"), /trackEvent\("pilot_checkout", tier\)/);
  assert.match(read("app/enterprise/pilot/page.tsx"), /trackEvent\("pilot_started"/);
  assert.match(read("app/campaigns/new/page.tsx"), /trackEvent\("campaign_created"/);
  assert.match(read("app/enterprise/page.tsx"), /trackEvent\("enterprise_contact"\)/);
});
