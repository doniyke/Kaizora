// The landing page is the Remix Studio's front door (Charles 2026-11-21): the studio's prompt box and
// settings, the navbar as a side panel, a sign-up pop-up on Generate, and what a visitor started
// carried into the studio once they are in.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const pending = await import(new URL("../lib/landingPending.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const D = "../app/remix/studio/[projectId]/";

function memoryStore() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

test("what a visitor started is kept, cleaned, and expires", () => {
  const store = memoryStore();
  const now = 1_800_000_000_000;
  pending.savePending(store, { text: "  a 10 s UGC ad  ", send: true }, now);
  assert.deepEqual(pending.readPending(store, now + 1000), { text: "a 10 s UGC ad", send: true, at: now });
  assert.equal(pending.readPending(store, now + pending.LANDING_PENDING_TTL_MS + 1), null, "an old idea is never sent by surprise");
  pending.savePending(store, { text: "x".repeat(7000) }, now);
  assert.equal(pending.readPending(store, now).text.length, 6000, "the box's own limit");
  pending.savePending(store, { text: "" }, now);
  assert.equal(store.getItem(pending.LANDING_PENDING_KEY), null, "nothing started, nothing kept");
  pending.savePending(store, { text: "idea", enhance: true, send: true }, now);
  assert.deepEqual(pending.readPending(store, now), { text: "idea", send: true, at: now }, "Generate wins over Enhance");
  store.setItem(pending.LANDING_PENDING_KEY, "{not json");
  assert.equal(pending.readPending(store, now), null);
  pending.clearPending(store);
  assert.equal(store.getItem(pending.LANDING_PENDING_KEY), null);
});

test("only a page on this site is opened after sign-in", () => {
  for (const bad of ["//evil.com", "/\\evil.com", "https://evil.com", "javascript:alert(1)", "", 42, null]) assert.equal(pending.safeNext(bad), null, String(bad));
  assert.equal(pending.safeNext("/campaigns"), "/campaigns");
  const store = memoryStore();
  pending.savePending(store, { next: "//evil.com" }, 1);
  assert.equal(pending.readPending(store, 2), null);
});

test("a prompt or the elements go to the studio; otherwise the page asked for", () => {
  assert.equal(pending.pendingDestination({ text: "idea", send: true, at: 1 }), "/remix/studio/new");
  assert.equal(pending.pendingDestination({ library: true, at: 1 }), "/remix/studio/new");
  assert.equal(pending.pendingDestination({ next: "/decision-layer", at: 1 }), "/decision-layer");
  assert.equal(pending.pendingDestination(null), null);
});

test("the landing page is the studio's start screen, gated behind sign-up", () => {
  const page = read("../app/page.tsx");
  assert.match(page, /<AgentPrompt[\s\S]*frontDoor=\{\{/, "the studio's own prompt box");
  assert.match(page, /<SidePanel account=\{account\} createItems=\{landingCreateItems\(\)\} \/>/, "the navbar as a side panel");
  assert.match(page, /<StudioBackdrop fixed \/>/);
  assert.match(page, /openAuth\(\{ mode: "signup"/, "Generate asks a visitor to sign up");
  assert.match(page, /router\.push\("\/remix\/studio\/new"\)/, "a member goes straight into the studio with it");
  assert.match(page, /<ExampleWall items=\{work\} \/>/);
  assert.match(page, /<MarketplacePreview /);
  assert.match(page, /<MoreFromKaizora /);
  assert.match(page, /<Footer inPanel \/>/);
  const prompt = read(`${D}AgentPrompt.tsx`);
  assert.match(prompt, /if \(frontDoor\) return frontDoor\.gate\("generate", value\);/);
  assert.match(prompt, /if \(frontDoor\) return frontDoor\.gate\("enhance", from\);/);
  assert.match(prompt, /disabled=\{!frontDoor && !text\.trim\(\)\}/, "on the landing page Generate always answers");
  assert.match(prompt, /\{!frontDoor && <PromptHistoryButton/, "history needs a project");
});

test("Charles's prompt box: settings above, elements and buttons along the bottom, much larger", () => {
  const prompt = read(`${D}AgentPrompt.tsx`);
  const settings = prompt.indexOf("data-settings-row");
  const box = prompt.indexOf("ref={boxRef}");
  assert.ok(settings > 0 && box > settings, "the settings row comes before the box");
  assert.match(prompt, /open \? "order-1 basis-full"/, "the text has the whole top of the box");
  assert.match(prompt, /open \? "order-3 min-w-0 flex-1 flex-wrap"/, "elements along the bottom");
  assert.match(prompt, /open \? "order-4 ml-auto"/, "the buttons and Generate at the bottom right");
  assert.match(prompt, /open \? "order-2 basis-full h-px/, "a line between the text and its settings");
  assert.match(prompt, /lg:max-w-\[min\(80vw,1480px\)\]/, "about 80% of the screen");
  assert.match(prompt, /min-h-\[120px\] sm:min-h-\[148px\]/, "and taller");
});

test("visitors see the prices from a public price list; the studio's route still needs sign-in", () => {
  const pub = read("../app/api/credits/quality-prices/route.ts");
  assert.doesNotMatch(pub, /requireRemixUser|getUser|owner_id|user_id/, "nothing about any account");
  assert.match(pub, /qualityPriceList\(\)/);
  assert.match(read("../app/api/remix/quality-prices/route.ts"), /await requireRemixUser\(req\)/);
  assert.match(read(`${D}AgentPrompt.tsx`), /visitor \? "\/api\/credits\/quality-prices" : "\/api\/remix\/quality-prices"/);
});

test("the pop-up signs in with the login page's own checks", () => {
  const finish = read("../lib/finishSignIn.ts");
  assert.match(finish, /is_banned/);
  assert.match(finish, /setBetaEmailCookie\(user\.email\)/);
  assert.match(finish, /claimWelcomeCredits\(\)/);
  assert.match(finish, /return \{ go: "\/complete-profile" \}/);
  assert.match(read("../app/(auth)/login/page.tsx"), /await finishSignIn\(data\.session\)/);
  const modal = read("../app/components/kaizora/AuthModal.tsx");
  assert.match(modal, /await finishSignIn\(session\)/);
  assert.match(modal, /if \(age < MIN_AGE\)/, "18 and over, as on the sign-up page");
  assert.match(modal, /if \(!terms\)/);
  assert.match(modal, /redirectTo: `\$\{window\.location\.origin\}\/callback`/);
  assert.match(read("../app/layout.tsx"), /<AuthModalHost \/>/);
});

test("the studio carries out a landing start once, in an empty project", () => {
  const page = read(`${D}page.tsx`);
  assert.match(page, /v\.length === 0 && !activeJob && p\.source !== "decision_layer" \? readPending/);
  assert.match(page, /clearPending\(window\.localStorage\);\s*setLandingStart\(started\);/, "taken once: a reload never sends it again");
  assert.match(page, /send \? AGENT_ASK_EVENT : enhance \? AGENT_ENHANCE_EVENT : AGENT_RESTORE_EVENT/);
  assert.match(read(`${D}studioChoices.ts`), /QUALITY_KEY = "kaizora_remix_quality"/, "the landing page's settings are the studio's");
});

test("marketplace cards carry no date; the phoenix holds still for reduced motion", () => {
  const cards = read("../app/components/kaizora/landing/MarketplacePreview.tsx");
  assert.doesNotMatch(cards, /created_at|toLocaleDateString/);
  assert.doesNotMatch(read("../app/components/kaizora/landing/usePublicWork.ts"), /select\([^)]*created_at/);
  const css = read("../app/globals.css");
  assert.match(css, /\.kz-phoenix-in, \.kz-phoenix-glow, \.kz-phoenix-pass, \.kz-ember \{ animation: none; \}/);
  assert.match(read("../app/components/kaizora/landing/ExampleWall.tsx"), /prefers-reduced-motion/);
});
