// The landing page's frame on every page (Charles 2026-11-21: "You have the blueprint for the remainder of
// the site in the landing page. Apply it site wide"; "a lot of the pages don't have a back button and what
// is your plan for the old navbar?"; "I like the new side panel look but it doesn't seem to work for
// dashboard"; "The pricing page for sure needs an ui update").
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const frame = await import(new URL("../lib/siteFrameRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const src0 = () => read("../app/components/SiteFrame.tsx");

test("every page is in the side panel's frame, but the sign-in pages", () => {
  for (const p of ["/marketplace", "/pricing", "/creator", "/creator/jobs/1", "/campaigns/new", "/decision-layer", "/terms", "/remix", "/remix/studio/regenerate/new", "/assets/9"]) {
    assert.equal(frame.inSiteFrame(p), true, p);
  }
  for (const p of ["/", "/remix/studio/new", "/remix/studio/0b1c2d3e-0000-4000-8000-000000000000"]) {
    assert.equal(frame.ownsPanel(p), true, `${p} draws its own`);
    assert.equal(frame.inSiteFrame(p), false);
  }
  for (const p of ["/login", "/signup", "/callback", "/complete-profile", "/reset-password"]) {
    assert.equal(frame.outsideFrame(p), true, p);
  }
  // 2026-11-21: the admin pages too, their links the panel's Admin group.
  for (const p of ["/superadmin", "/superadmin/users/1"]) assert.equal(frame.inSiteFrame(p), true, p);
  assert.equal(frame.inAdmin("/superadmin/pricing"), true);
  assert.equal(frame.inAdmin("/marketplace"), false);
});

test("a Back button on pages that aren't the panel's own places", () => {
  const cases: Array<[string, string | null]> = [
    ["/terms", "/"],
    ["/campaigns/abc", "/campaigns"],
    ["/campaigns/creators/abc", "/campaigns/creators"],
    ["/creator/jobs/123", "/creator/jobs"],
    ["/community/profile/u1", "/community"],
    ["/checkout/plan1", "/pricing"],
    ["/remix/studio/hybrid/9", "/remix"],
    ["/remix/review/9", "/remix"],
    ["/share/tok", "/marketplace"],
    ["/credits", null],
    ["/usage", null],
    ["/profile", null],
    ["/community/feed", null],
    // The panel's own places: none.
    ["/marketplace", null],
    ["/pricing", null],
    ["/creator", null],
    ["/creator/jobs", null],
    ["/decision-layer", null],
    // Their own back link already.
    ["/assets/9", null],
    ["/cart", null],
    ["/decision-layer/history/1", null],
    ["/marketplace/bundles/1", null],
    // Outside the frame.
    ["/login", null],
    ["/", null],
    ["/superadmin", null],
    ["/superadmin/pricing", null],
    ["/superadmin/users/1", "/superadmin/users"],
  ];
  for (const [path, want] of cases) assert.equal(frame.backTarget(path), want, path);
  const src = read("../app/components/SiteFrame.tsx");
  assert.match(src, /if \(pagesSeen > 1 && window\.history\.length > 1\) router\.back\(\);\n          else router\.push\(target\);/, "back to the page they came from on this site, else up");
});

test("the panel marks the page shown, the most specific link winning", () => {
  assert.equal(frame.activeHref("/creator/jobs", ["/creator", "/creator/jobs", "/marketplace"]), "/creator/jobs");
  assert.equal(frame.activeHref("/creator", ["/creator", "/creator/jobs"]), "/creator");
  assert.equal(frame.activeHref("/marketplace", ["/", "/marketplace"]), "/marketplace", "Create (/) only on the landing page");
  assert.equal(frame.activeHref("/", ["/", "/marketplace"]), "/");
  assert.equal(frame.activeHref("/remix/studio/new", ["/remix/studio/new?resume=1", "/remix"]), "/remix/studio/new", "queries ignored");
  assert.equal(frame.activeHref("/terms", ["/", "/marketplace"]), null);
  const panel = read("../app/components/kaizora/SidePanel.tsx");
  assert.match(panel, /const here = activeHref\(pathname \?\? "\/", groups\.flatMap/);
  assert.match(panel, /const isOn = \(it: PanelItem\) => it\.active \?\?/, "a group can set its own (the studio's tools)");
  assert.match(read("../app/remix/studio/[projectId]/StudioNav.tsx"), /href: "\/remix", active: false \}/, "the studio is the Create page, not Projects");
});

test("the frame replaces the navbar, and the creator dashboard's sidebar is a panel group", () => {
  const layout = read("../app/layout.tsx");
  assert.match(layout, /<SiteFrame>\{children\}<\/SiteFrame>/);
  assert.doesNotMatch(layout, /Navbar/, "the old navbar is gone");
  assert.match(src0(), /adminItems=\{inAdmin\(pathname\) \? ADMIN_NAV : undefined\}/, "the admin pages' links, in the panel");
  assert.equal((read("../app/components/adminNav.ts").match(/href: "\/superadmin/g) ?? []).length, 23, "every admin page");
  assert.doesNotMatch(read("../app/superadmin/layout.tsx"), /<aside|fixed left-0 top-14/, "no second sidebar");
  assert.match(read("../app/components/Footer.tsx"), /if \(!inPanel && !outsideFrame\(pathname\)\) return null;/, "framed pages draw it beside the panel");
  const src = read("../app/components/SiteFrame.tsx");
  assert.match(src, /<SidePanel\s+account=\{account\}\s+createItems=\{landingCreateItems\(\)\}\s+adminItems=/);
  assert.match(src, /<StudioBackdrop fixed \/>/, "the landing page's dots behind every page");
  assert.match(src, /<Footer inPanel \/>/);
  // 2026-11-22: under Business › Dashboard, not a second Dashboard group (Charles: "there still is the other
  // dashboard in business is that by design").
  assert.match(src, /dashboardItems=\{inDashboard \? dashboardItems\(reports\) : undefined\}/);
  const panel2 = read("../app/components/kaizora/SidePanel.tsx");
  assert.match(panel2, /\.\.\.\(dashboardItems \? \{ children: dashboardItems, active: false \} : \{\}\)/, "one Dashboard, its pages under it");
  assert.doesNotMatch(src, /title: "Dashboard"/);
  for (const label of ["Overview", "Assets", "Commerce AI", "Briefs", "Jobs", "Earnings", "Reports", "Settings"]) assert.match(src, new RegExp(`label: "${label}"`));
  assert.match(src, /badge: pendingReports \|\| undefined/, "the pending reports count, as on the old sidebar");
  const creator = read("../app/creator/layout.tsx");
  assert.doesNotMatch(creator, /CreatorSidebar/);
  assert.match(creator, /h-\[calc\(100dvh-3\.5rem-var\(--back-row\)\)\] lg:h-\[calc\(100dvh-var\(--back-row\)\)\]/, "beside the panel, under the phone bar and the Back row");
  assert.match(creator, /"--back-row": backTarget\(pathname\) \? "3rem"/, "only where the frame shows Back");
  assert.match(readFileSync(new URL("../app/components/SiteFrame.tsx", import.meta.url), "utf8"), /className="flex h-12 items-end/, "the row is the 3rem it counts on");
});

test("the pricing page in the landing page's look", () => {
  const src = read("../app/pricing/page.tsx");
  assert.doesNotMatch(src, /min-h-screen bg-black/, "the dots show through");
  assert.match(src, /rounded-2xl border p-5 md:p-6/, "plans as the landing page's cards");
  assert.match(src, /QUALITY_TIERS\.map\(\(tier\) => \{/, "the studio's three qualities, per second");
  assert.match(src, /fetch\("\/api\/credits\/quality-prices"\)/, "the public list: visitors see it too");
  assert.match(src, /\{visitor && welcome && \(/, "the free credits for a visitor");
  assert.match(src, /Recycle\. Remix\. <span className="text-rose-400">Resell\.<\/span>/);
  assert.doesNotMatch(src, /text-\[(8|9|10)px\]/, "no tiny text");
});

// Charles 2026-11-22: "several pages are just laid over the new background not the cards of the page over the
// new background", then "The others just need the correct background with cards on the background": no sheet over
// the stage; the dots show and each box on a page is a solid card.
test("pages on the landing page's stage, their boxes solid cards", () => {
  assert.doesNotMatch(src0(), /data-page-surface/, "no sheet over the dots");
  assert.doesNotMatch(read("../app/creator/layout.tsx"), /bg-\[#0c0c0e\]/);
  const assets = read("../app/creator/assets/page.tsx");
  assert.match(assets, /className="group relative bg-\[#121214\] border border-white\/10 hover:border-white\/20 transition-all duration-300 cursor-pointer overflow-hidden rounded-2xl"/, "an asset is a rounded solid card");
  assert.doesNotMatch(assets, /text-gray-600/, "secondary text readable");
});

// Charles 2026-11-22: "I should be able to collapse the dashboard by clicking on it again."
test("Dashboard folds its pages away when clicked again, and shows where you are while folded", () => {
  const panel = read("../app/components/kaizora/SidePanel.tsx");
  assert.match(panel, /onClick: \(\) => setFolded\(\(f\) => \(\{ \.\.\.f, \[it\.key\]: !shut \}\)\),/);
  assert.match(panel, /\{!shut && <div className=\{`mt-0\.5 space-y-0\.5/, "its pages only while open");
  assert.match(panel, /active: shut && childOn,/, "folded: the section marks the page you're on");
  assert.match(panel, /if \(!it\.keepOpen\) onNavigate\?\.\(\);/, "folding doesn't close the phone menu");
});

test("admin pages: the admin pages only, nothing of the user's side (Charles 2026-11-23)", () => {
  const panel = read("../app/components/kaizora/SidePanel.tsx");
  assert.match(panel, /const groups: Array<\{ title: string; items: PanelItem\[\] \}> = adminItems\s+\? \[\{ title: "Admin", items: adminItems \}\]/, "on the admin pages: the Admin group alone");
  assert.match(panel, /\.\.\.\(isAdmin \? \[\{ title: "Admin", items: \[\{ key: "admin", label: "Admin Dashboard", icon: ShieldCheck, href: "\/superadmin" \}\] \}\] : \[\]\)/, "elsewhere: one link to it");
  // Staging: the admin's profile role isn't "superadmin"; the admin pages let him in by email, so the link does too.
  assert.match(panel, /const isAdmin = isSuperadminRole\(account\.role\) \|\| isSuperadminEmail\(account\.user\?\.email\);/);
  // No credits, notifications, cart, music, Profile or Agency library there; the logo goes to the admin overview.
  assert.match(panel, /\{!adminPages && <CreditsCard /);
  assert.match(panel, /\) : adminPages \? null : \(/, "the phone bar's credits and bell");
  assert.match(panel, /\{!isAdmin && !adminPages && \(/, "music, notifications, cart");
  assert.match(panel, /\{!adminPages && \(\s+<>\s+<Link href="\/profile"/);
  assert.match(panel, /<Link href=\{adminPages \? "\/superadmin" : "\/"\}/);
  assert.match(read("../app/components/SiteFrame.tsx"), /\{!inAdmin\(pathname\) && <Footer inPanel \/>\}/, "no site footer");
  assert.match(read("../app/components/adminNav.ts"), /key: "admin-home", label: "Overview"/);
});
