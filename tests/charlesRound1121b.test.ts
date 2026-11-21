// Charles 2026-11-21, evening: the Decision Layer needs up to 8 minutes ("The current time limit is not
// near enough time"); the ad-type chips larger and as wide as the prompt box; one big card under the three
// "More in Kaizora" cards explaining briefs for creators.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const beat = await import(new URL("../lib/heartbeatResponse.ts", import.meta.url).href);
const timing = await import(new URL("../lib/decisionLayerTiming.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("a long analysis keeps the connection alive and still answers plain JSON", async () => {
  const res = beat.withHeartbeat(async () => {
    await new Promise((r) => setTimeout(r, 250));
    return Response.json({ success: true, evaluation: { decision: "yes" } }, { status: 201 });
  }, 20);
  assert.equal(res.status, 200, "sent at once");
  assert.match(res.headers.get("cache-control") ?? "", /no-transform/, "gzip would hold the spaces back");
  const text = await res.text();
  assert.match(text, /^ {2,}\{/, "a space at once, and more while it works");
  const data = JSON.parse(text);
  assert.deepEqual(data, { success: true, evaluation: { decision: "yes" }, httpStatus: 201 });
  assert.equal(beat.failedAnswer({ ok: true }, data), false);

  const refused = JSON.parse(await beat.withHeartbeat(async () => Response.json({ error: "Insufficient credits.", creditError: true }, { status: 402 }), 20).text());
  assert.equal(refused.httpStatus, 402);
  assert.equal(beat.failedAnswer({ ok: true }, refused), true, "its real status, inside the answer");
  const broken = JSON.parse(await beat.withHeartbeat(async () => { throw new Error("boom"); }, 20).text());
  assert.deepEqual(broken, { success: false, error: "The analysis failed. Please try again.", httpStatus: 500 });
  assert.equal(beat.failedAnswer({ ok: false }, {}), true);
});

test("every Decision Layer analysis answers through the heartbeat, and the page reads its status", () => {
  for (const route of ["decision-layer-video", "decision-layer", "decision-layer-audio", "decision-layer-text"]) {
    const src = read(`../app/api/${route}/evaluate/route.ts`);
    assert.match(src, /export async function POST\((request|req): NextRequest\) \{\n  return withHeartbeat\(\(\) => evaluate\((request|req)\)\);\n\}/, route);
  }
  const page = read("../app/decision-layer/page.tsx");
  assert.match(page, /if \(failedAnswer\(response, data\)\) \{/);
  assert.match(page, /const CLIENT_LIMIT_MS = VIDEO_ANALYSIS_LIMIT_MS \+ 60_000;/, "the page waits past the server's own limit");
  assert.equal(timing.VIDEO_ANALYSIS_LIMIT_MS, 8 * 60_000);
  assert.match(read("../app/decision-layer/DecisionResults.tsx"), /videos up to eight minutes/);
});

test("the ad-type chips are larger and as wide as the prompt box on the start screen", () => {
  const src = read("../app/remix/studio/[projectId]/AdShowcase.tsx");
  assert.match(src, /compact \? "flex flex-wrap justify-center gap-2" : "grid w-full grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 lg:grid-cols-6"/);
  assert.match(src, /group flex w-full items-center gap-2\.5 h-12 sm:h-14/);
  assert.match(src, /min-w-0 text-left leading-tight line-clamp-2/, "the whole name, never cut off");
  // They sit in the prompt box's own container, so "w-full" is the box's width.
  const prompt = read("../app/remix/studio/[projectId]/AgentPrompt.tsx");
  assert.ok(prompt.indexOf("lg:max-w-[min(80vw,1480px)]") < prompt.indexOf("<AdChips onPick={pickAd} compact={hasResult} />"));
});

test("one card under the three explains briefs for creators, as wide as the three", () => {
  const src = read("../app/components/kaizora/landing/MoreFromKaizora.tsx");
  assert.ok(src.indexOf('<div className="grid grid-cols-1 md:grid-cols-3 gap-4">') < src.indexOf("<BriefsForCreators signedIn={signedIn} />"), "under the three cards, in the same section");
  for (const step of ["Set your profile", "Get matched", "Say yes", "Make it", "Get paid"]) assert.match(src, new RegExp(`title: "${step}"`));
  assert.match(src, /You have 48 hours to accept\. The brand pays up front and KAIZORA holds it\./, "as the campaign flow is built (CREATOR_RESPONSE_HOURS)");
  assert.match(src, /const href = "\/creator\/briefs\/profile";/);
  assert.match(src, /savePending\(window\.localStorage, \{ next: href \}\);/, "a visitor signs up first, then lands there");
  assert.match(read("../lib/campaigns/catalog.ts"), /export const CREATOR_RESPONSE_HOURS = 48;/);
});

test("Recycle. Remix. Resell. is back in the hero and on the Marketplace card", () => {
  assert.match(read("../app/page.tsx"), /Recycle\. Remix\. <span className="text-rose-400">Resell\.<\/span>/);
  assert.match(read("../app/components/kaizora/landing/MoreFromKaizora.tsx"), /title: "Recycle\. Remix\. Resell\.",/);
});

// Charles 2026-11-21, with his thumbnail: "The fire phoenix in this thumbnail is what I was referring to as the
// icon animation. It would need to be high resolution and HD."
test("the landing page's icon is a fire phoenix clip once it is made, the logo mark until then", async () => {
  const brand = await import(new URL("../lib/brandAssets.ts", import.meta.url).href);
  assert.equal(brand.PHOENIX_FIRE.video, "/brand/phoenix-fire.mp4");
  const fire = read("../app/components/kaizora/PhoenixFire.tsx");
  assert.match(fire, /if \(!PHOENIX_FIRE\.ready\) return <PhoenixMark size=\{fallbackSize\} \/>;/, "never asks for a file that isn't there");
  assert.match(fire, /mix-blend-screen/, "the black falls away on the stage");
  assert.match(fire, /autoPlay\s+loop\s+muted\s+playsInline/);
  assert.match(fire, /\(prefers-reduced-motion: reduce\)/, "the still frame for less motion");
  assert.match(read("../app/page.tsx"), /<PhoenixFire size=\{190\} fallbackSize=\{76\} \/>/);
  const script = read("../scripts/generate-phoenix.mts");
  assert.match(script, /bytedance\/seedance-2\.5\/us\/text-to-video/);
  assert.match(script, /split\[a\]\[b\];\[b\]reverse\[r\];\[a\]\[r\]concat=n=2/, "forward then back: no jump in the loop");
  assert.match(script, /replace\("ready: false,", "ready: true,"\)/);
  assert.match(script, /--from/, "a clip made in the Remix Studio can be used instead");
});
