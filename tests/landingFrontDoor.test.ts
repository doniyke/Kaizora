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
  assert.match(page, /<SidePanel account=\{account\} createItems=\{landingCreateItems\(\{ studioActive: true \}\)\} \/>/, "the navbar as a side panel, the Remix Studio marked");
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
  // 2026-11-21: sent only once the visitor's photos are in (sendNow); otherwise it waits in the box.
  assert.match(page, /sendNow && send \? AGENT_ASK_EVENT : sendNow && enhance \? AGENT_ENHANCE_EVENT : AGENT_RESTORE_EVENT/);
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

// ── Trying it before signing up (Davis 2026-11-21: "the goal is to get people in, they try things out on
// the home screen before sign in or sign up") ──

const ideas = await import(new URL("../lib/landingIdeas.ts", import.meta.url).href);
const photosLib = await import(new URL("../lib/visitorPhotos.ts", import.meta.url).href);

test("an ad type fills a complete example at its own length and shape", () => {
  const ugc = ideas.landingIdeaFor("A 10-second UGC ad with my characters and products");
  assert.equal(ugc.format, "ugc");
  assert.equal(ugc.duration, 15);
  assert.equal(ugc.aspectRatio, "9:16");
  assert.match(ugc.prompt, /^A 15-second UGC ad: a woman in her late 20s/);
  for (const label of ["DTC", "Testimonial", "Unboxing", "Problem → Solution", "Before / After"]) {
    const idea = ideas.landingIdeaFor(`A 10-second ${label} ad with my characters and products`);
    assert.ok(idea, label);
    assert.match(idea.prompt, new RegExp(`^A ${idea.duration}-second `), "the length it is set to");
    assert.doesNotMatch(idea.prompt, /my characters|my products/, "a visitor has none yet");
  }
  assert.equal(ideas.landingIdeaFor("Make all 6 ad types from my characters and products"), null, "the studio's own shortcut stays");
  assert.equal(ideas.landingIdeaFor("my own words"), null);
  const prompt = read(`${D}AgentPrompt.tsx`);
  assert.match(prompt, /const idea = frontDoor \? landingIdeaFor\(shortcut\) : null;/, "only on the landing page");
  assert.match(prompt, /onPrefs\(\{ \.\.\.prefs, type: "video", duration: idea\.duration, aspectRatio: idea\.aspectRatio \}\);/);
});

test("the box says what it would cost against the free credits", () => {
  const prices = { budget: { video10s: 30, image: 4 }, standard: { video10s: 70, image: 6 } };
  assert.deepEqual(ideas.roughCredits(prices, "budget", { duration: 15 }), { credits: 45, seconds: 15 });
  assert.deepEqual(ideas.roughCredits(prices, "standard", {}), { credits: 70, seconds: 10 }, "Auto: about 10 s");
  assert.deepEqual(ideas.roughCredits(prices, "standard", { type: "image" }), { credits: 6, seconds: null });
  assert.equal(ideas.roughCredits(null, "budget", {}), null, "before the prices are in");
  assert.equal(ideas.roughCredits(prices, "premium", {}), null);
  const page = read("../app/page.tsx");
  assert.match(page, /`≈\$\{estimate\.credits\} credits · free with sign-up`/);
  assert.match(page, /`≈\$\{estimate\.credits\} credits · \$\{free\} free to start`/);
  assert.match(page, /onClick=\{\(\) => saveQuality\("budget"\)\}/, "Budget, when it fits the free credits, one click away");
  assert.match(read(`${D}AgentPrompt.tsx`), /const priceLists = new Map<string, Promise<Prices \| null>>\(\);/, "one price list per page");
});

test("photos kept from a visit go into the studio after sign-up; Elements is behind sign-up", () => {
  const img = (name: string, size = 1000, type = "image/jpeg") => ({ name, size, type }) as unknown as File;
  const { kept, skipped } = photosLib.mergeVisitorPhotos([img("a")], [img("b"), img("doc", 10, "application/pdf"), img("big", 20 * 1024 * 1024), img("c"), img("d"), img("e")]);
  assert.deepEqual(kept.map((f: File) => f.name), ["a", "b", "c", "d"], "four at most: a person, a product, an outfit, a style");
  assert.equal(skipped, 3, "the PDF, the 20 MB one, and the fifth");
  // Kept with the start; the studio is where they go.
  const store = memoryStore();
  pending.savePending(store, { photos: 9 }, 1);
  assert.deepEqual(pending.readPending(store, 2), { photos: 4, at: 1 });
  assert.equal(pending.pendingDestination({ photos: 2, at: 1 }), "/remix/studio/new");
  pending.savePending(store, { photos: 2, next: "/campaigns" }, 1);
  assert.equal(pending.readPending(store, 2).next, undefined, "photos go to the studio, not another page");

  // 2026-11-22: visitors don't add photos any more (Charles: free photo adding "might give the user the impression
  // that our elements and characters are simple as just to download"); Elements asks them to sign up. The studio
  // still takes photos kept from before.
  const page = read("../app/page.tsx");
  assert.doesNotMatch(page, /visitorPhotos|VisitorPhotoChips/);
  assert.match(page, /library: action === "elements" \}\);/);
  const studio = read(`${D}page.tsx`);
  assert.match(studio, /window\.dispatchEvent\(new CustomEvent\(ADD_ELEMENTS_EVENT, \{ detail: files \}\)\);/, "added as elements, with the usual rights question");
  assert.match(studio, /if \(wait && references\.length >= wait\.want\) \{\n      photoWait\.current = null;\n      wait\.carryOut\(true\);/, "the prompt goes once they're in");
  assert.match(studio, /carryOut\(false\);\n      \}, PHOTO_WAIT_MS\);/, "never sent without them: it waits in the box");
  assert.match(read("../lib/visitorPhotos.ts"), /maxAgeMs: 24 \* 60 \* 60 \* 1000/);
});

// ── Charles 2026-11-27: "the videos on the landing page have a play button but you can't play the video
// from the landing page" ──

test("a video on the example wall plays on the landing page, with its sound and controls", () => {
  const wall = read("../app/components/kaizora/landing/ExampleWall.tsx");
  assert.match(wall, /<button key=\{w\.id\} type="button" onClick=\{\(\) => setPlaying\(w\)\}/, "a video card is a button that plays it");
  assert.match(wall, /<WallPlayer work=\{playing\} views=\{playing \? viewsOf\(playing\) : 0\} onClose=\{close\} onCounted=\{counted\} \/>/);
  assert.match(wall, /<Link key=\{w\.id\} href=\{`\/assets\/\$\{w\.id\}`\}/, "a picture still opens its listing");
  const player = read("../app/components/kaizora/landing/WallPlayer.tsx");
  const video = player.slice(player.indexOf("<video"), player.indexOf("/>", player.indexOf("<video")));
  assert.match(video, /\bcontrols\b/);
  assert.match(video, /\bautoPlay\b/);
  assert.doesNotMatch(video, /\bmuted\b/, "played with its sound");
  assert.match(player, /role="dialog"/);
  assert.match(player, /e\.key === "Escape"/);
  assert.match(player, /href=\{`\/assets\/\$\{work\.id\}`\}/, "the listing is one tap away");
});

// ── Charles 2026-11-27: "Will the videos have a view count?" … "Yes add counting" ──

const views = await import(new URL("../lib/viewCountRules.ts", import.meta.url).href);

test("view counts read like a video site: 1 view, 12 views, 1.2K, 3.4M", () => {
  assert.equal(views.viewsLabel(1), "1 view");
  assert.equal(views.viewsLabel(0), "0 views");
  assert.equal(views.viewsLabel(12), "12 views");
  assert.equal(views.shortCount(999), "999");
  assert.equal(views.shortCount(1000), "1K");
  assert.equal(views.shortCount(1250), "1.2K");
  assert.equal(views.shortCount(12_900), "12K");
  assert.equal(views.shortCount(999_999), "999K");
  assert.equal(views.shortCount(3_450_000), "3.4M");
  assert.equal(views.shortCount(Number.NaN), "0");
  assert.equal(views.shortCount(-5), "0");
});

test("a landing page play counts once per video per browser session", () => {
  const store = memoryStore();
  assert.equal(views.shouldCountView(store, "a"), true);
  assert.equal(views.shouldCountView(store, "a"), false, "tapping it again doesn't inflate it");
  assert.equal(views.shouldCountView(store, "b"), true);
  assert.equal(views.shouldCountView(null, "a"), true, "no storage: counted, like the listing page");
  const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
  assert.equal(views.shouldCountView(broken, "a"), true);
});

test("the landing counts a real play through the listing's own view route, and shows the counts", () => {
  const player = read("../app/components/kaizora/landing/WallPlayer.tsx");
  assert.match(player, /onPlaying=\{countPlay\}/, "counted when it really plays, not when the player opens");
  assert.match(player, /fetch\(`\/api\/assets\/\$\{assetId\}\/view`/);
  assert.match(player, /Authorization: `Bearer \$\{token\}`/, "the owner's own plays are skipped by the server");
  assert.match(player, /viewsLabel\(views\)/);
  const wall = read("../app/components/kaizora/landing/ExampleWall.tsx");
  assert.match(wall, /<ViewsChip views=\{viewsOf\(w\)\} \/>/);
  assert.match(read("../app/components/kaizora/landing/usePublicWork.ts"), /owner_id, views_count"\)/);
  assert.match(read("../app/components/kaizora/landing/MarketplacePreview.tsx"), /viewsLabel\(w\.views\)/);
  assert.match(read("../app/api/assets/[id]/view/route.ts"), /userData\.user\.id === asset\.owner_id/);
});
