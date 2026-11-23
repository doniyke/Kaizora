// A clean, full-screen Remix Studio: no site footer on the canvas, the side panel in place of
// the navbar (with the balance), one-step uploads, and notes behind an ⓘ —
// while consent text, prices and warnings stay visible.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const paths = await import(new URL("../lib/remix/studioPaths.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const D = "../app/remix/studio/[projectId]/";

test("full screen only on the studio canvas (classic studio keeps the site chrome)", () => {
  for (const p of ["/remix/studio/new", "/remix/studio/0b1c2d3e-0000-4000-8000-000000000000", "/remix/studio/new/"]) assert.equal(paths.isStudioCanvas(p), true, p);
  for (const p of ["/remix", "/remix/studio/regenerate", "/remix/studio/transform", "/remix/studio/hybrid", "/remix/studio/new/extra", "/", null]) {
    assert.equal(paths.isStudioCanvas(p), false, String(p));
  }
  assert.match(read("../app/components/Footer.tsx"), /isStudioCanvas\(pathname\)\) return null;/);
  const page = read(`${D}page.tsx`);
  assert.doesNotMatch(page, /sm:pr-\[420px\]/, "no side panel to make room for: the agent answers above the prompt bar");
  assert.doesNotMatch(page, /Remix Canvas · beta/);
});

// Charles 2026-11-11 asked for the full navbar in the studio; on 2026-11-21 the navbar became cards in the
// left panel, on the landing page (the studio's front door) and in the studio, with every destination kept.
test("the navbar becomes the side panel on the landing page and in the studio", () => {
  for (const p of ["/", "/remix/studio/new", "/remix/studio/0b1c2d3e-0000-4000-8000-000000000000"]) assert.equal(paths.hasSidePanel(p), true, p);
  for (const p of ["/marketplace", "/remix", "/remix/studio/regenerate", "/campaigns", "/login", "", null]) assert.equal(paths.hasSidePanel(p), false, String(p));
  // 2026-11-21: the panel frames every page, admin included (SiteFrame.tsx); the old navbar is gone.
  assert.ok(!existsSync(fileURLToPath(new URL("../app/components/Navbar.tsx", import.meta.url))), "no old navbar");
  assert.doesNotMatch(read("../app/layout.tsx"), /Navbar/);
  const site = read("../app/components/siteNav.ts");
  const panel = read("../app/components/kaizora/SidePanel.tsx");
  for (const href of ["/marketplace", "/my-assets", "/community", "/decision-layer", "/pricing", "/enterprise", "/creator", "/remix/studio/new?resume=1", "/campaigns", "/agency"]) {
    assert.ok(site.includes(`"${href}"`) || href === "/decision-layer", `navbar: ${href}`);
    // The studio's address is one shared constant since 2026-11-23 (lib/remix/studioPaths.ts REMIX_STUDIO_HREF).
    const viaConstant = href === "/remix/studio/new?resume=1" && panel.includes("href: REMIX_STUDIO_HREF");
    assert.ok(panel.includes(`href: "${href}"`) || viaConstant, `side panel: ${href}`);
  }
  // Who is signed in, the proxy's cookie, suspended accounts: one hook for both.
  assert.match(read("../app/components/SiteFrame.tsx"), /useSiteAccount\(\)/, "the frame keeps the account (the old navbar did)");
  assert.match(read(`${D}StudioNav.tsx`), /useSiteAccount\(\)/);
  assert.match(read("../app/components/useSiteAccount.ts"), /setBetaEmailCookie\(data\.user\?\.email\)/);
  const page = read(`${D}page.tsx`);
  assert.match(page, /className=\{`fixed inset-x-0 bottom-0 top-14 lg:top-0 z-30 /, "the canvas starts under the phone bar, at the top on wide screens");
  assert.doesNotMatch(page, /<StudioCredits/, "the balance is in the panel (and the phone bar)");
  assert.match(panel, /lg:hidden fixed inset-x-0 top-0 z-40 h-14/, "phones get a slim bar whose menu opens the panel");
});

test("one-step upload: rights confirmed once, several files, audio asks music / own voice / consent", () => {
  const s = read(`${D}ReferenceStack.tsx`);
  assert.match(s, /type="file" multiple/);
  // Charles 2026-11-07: the add button is always there; the rights question comes at the moment of adding.
  assert.match(s, /disabled=\{full \|\| shrinking !== null\}/, "the add button is never hidden behind the rights box");
  assert.match(s, /if \(!rightsConfirmed\) \{\s*setAskTicked\(false\);\s*setAsking\(files\?\.length \? files : "pick"\);\s*return;/, "nothing uploads before the rights box is ticked");
  assert.match(s, /requestAdd\(Array\.from\(e\.dataTransfer\.files\)\)/, "drops too");
  assert.match(s, /if \(\(!rightsConfirmed && !justConfirmed\) \|\| files\.length === 0\) return;/);
  assert.match(s, /disabled=\{!askTicked\}/, "the creator ticks the box themselves");
  assert.match(s, /body: \{ storagePath: path, rightsConfirmed: true, \.\.\.\(voiceConsent \? \{ voiceConsent, role: "voice" \} : role \? \{ role \} : \{\}\) \}/);
  // Audio uploads at once as music or sound; only speech the analysis heard asks, on its card, to keep it as a voice.
  assert.match(s, /await uploadOne\(file, file\.type\.startsWith\("audio\/"\) \? "music" : null\);/);
  assert.match(s, /\(ref\.dna as \{ kind\?: string \} \| null\)\?\.kind === "speech"/);
  assert.match(s, /\[\["self", "It's my voice"\], \["written_consent", "I have their written consent"\]\]/);
  assert.match(s, /body: \{ voiceConsent: consent, role: "voice" \}/, "the consent is the creator's own tap");
  assert.match(s, /I own the files I upload or have the rights \(and any needed consent from people shown\) to use them\./);
});

test("notes behind ⓘ; consent and prices stay in plain sight", () => {
  const hint = read(`${D}Hint.tsx`);
  assert.match(hint, /aria-expanded=\{open\}/);
  assert.match(hint, /role="tooltip"/, "floats as a tooltip");
  assert.match(hint, /onMouseEnter=\{show\} onMouseLeave=\{hide\}/, "opens on hover");
  assert.match(hint, /onFocus=\{show\}/, "and on keyboard focus");
  assert.match(hint, /className="fixed z-\[70\]/, "floats above the page, so a panel edge never cuts it off");
  assert.match(hint, /Math\.min\(r\.left, window\.innerWidth - width - EDGE\)/, "kept inside the screen");
  assert.match(hint, /normal-case tracking-normal/, "plain text even under a capitalised heading");
  for (const [file, label] of [["StemsBar", "About stems"], ["CaptionsBar", "About captions"], ["DubBar", "About dubbing"], ["CanvasView", "About these ratings"], ["VariantsBar", "About other shapes"]]) {
    assert.match(read(`${D}${file}.tsx`), new RegExp(`<Hint label="${label}">`), file);
  }
  const dub = read(`${D}DubBar.tsx`);
  assert.match(dub, /<span>\{data\.consentText\}<\/span>/, "voice consent text is never hidden");
  assert.doesNotMatch(dub, /<Hint[^>]*>\{data\.consentText\}/, "and never put behind an ⓘ");
});

test("analysis is automatic: started on the server for every way a reference is added, followed live in the studio", () => {
  const auto = read("../lib/remix/autoAnalysis.ts");
  assert.match(auto, /after\(async \(\) => \{\s*const results = await Promise\.allSettled\(ids\.map\(\(id\) => analyzeWithRetry\(userId, projectId, id\)\)\);/);
  for (const [file, call] of [
    ["../app/api/remix/projects/[id]/references/route.ts", /analyzeSoon\(auth\.userId, id, \[reference\?\.id\]\);/],
    ["../app/api/remix/projects/route.ts", /analyzeSoon\(auth\.userId, result\.project\.id, result\.references\.map\(\(r\) => r\.id\)\);/],
    ["../app/api/remix/projects/[id]/narration/route.ts", /analyzeSoon\(auth\.userId, id, \[/],
    ["../app/api/remix/projects/[id]/subjects/route.ts", /analyzeSoon\(auth\.userId, id, pendingIds\);/],
    ["../lib/remix/agentApi.ts", /analyzeSoon\(ownerId, input\.project_id, \[/],
  ] as const) {
    assert.match(read(file), call, file);
  }
  const page = read(`${D}page.tsx`);
  assert.match(page, /const stuck = \(r\.dna_status === "pending" && age > 20_000\) \|\| r\.dna_status === "failed";\s*if \(stuck && !kicked\.current\.has\(r\.id\)\)/, "safety net: starts any the server never began, or retries a failure, once");
  assert.match(page, /pollsLeft\.current = 60;/, "follows it live, for a bounded time");
  const stack = read(`${D}ReferenceStack.tsx`);
  assert.doesNotMatch(stack, /Not analysed yet/);
  assert.doesNotMatch(stack, /Re-analyse|<select/, "no analyse button or role menu: the tile sets the role");
  assert.match(stack, /if \(reference\.dna_status !== "failed"\) return null;/, "only a failure is shown");
});
