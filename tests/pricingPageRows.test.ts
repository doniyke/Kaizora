// The pricing page shows Remix Studio prices as a few plain lines
// (Charles 2026-11-11: "You need to update the pricing page").
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const { pricingPageRows } = await import(new URL("../lib/remix/pricingPageRows.ts", import.meta.url).href);
const row = (action: string, credits: number, note = action) => ({ id: action, action, credits, note, icon: "Video" });

test("remix rows fold into per-second and per-picture lines; other rows stay", () => {
  const rows = pricingPageRows([
    row("decision_layer_image", 10, "Decision Layer — Image Analysis"),
    row("remix_video_5s", 30),
    row("remix_project_video_480p_5s", 20),
    row("remix_project_video_720p_5s", 40),
    row("remix_project_video_1080p_5s", 90),
    row("remix_project_video_720p_30s", 240, "TEST price on staging"),
    row("remix_project_video_480p_5s_standard", 15),
    row("remix_project_video_720p_5s_standard", 30),
    row("remix_project_video_480p_5s_budget", 10),
    row("remix_reference_video_second", 6),
    row("remix_reference_video_second_standard", 2),
    row("remix_reference_video_second_budget", 2),
    row("remix_image_2k", 4),
    row("remix_image_4k", 6),
    row("remix_image_2k_budget", 3),
    row("remix_image_4k_budget", 4),
    row("remix_project_audio", 10),
    row("remix_project_captions", 0),
  ]);
  const find = (id: string) => rows.find((r: { id: string }) => r.id === id);
  assert.equal(rows[0].note, "Decision Layer — Image Analysis");
  assert.equal(find("remix-video-Premium").credits, "4 / 8 / 18");
  assert.equal(find("remix-video-Premium").action, "per second · 480p / 720p / 1080p");
  assert.equal(find("remix-video-Standard").credits, "3 / 6");
  assert.equal(find("remix-video-Budget").credits, "2");
  // Budget is Wan (720p, up to 15 s; clip edits 10 s and one subject): its rows are keyed 480p from before.
  assert.equal(find("remix-video-Budget").action, "per second · up to 720p and 15 s · clip edits up to 10 s, one person or product");
  assert.equal(find("remix-reference-video").credits, "6 / 2 / 2");
  assert.equal(find("remix-reference-video").action, "per second of reference video sent · Premium / Standard / Budget");
  assert.equal(find("remix-image-Premium").credits, "4");
  assert.equal(find("remix-image-Premium").action, "per picture · 4K: 6");
  assert.equal(find("remix-image-Budget").credits, "3");
  assert.equal(find("remix-audio").credits, "10");
  assert.equal(rows.length, 8, "no raw remix rows, no test notes, nothing unpriced");
  assert.ok(!rows.some((r: { note: string }) => /TEST|free until priced/.test(r.note)));
});

test("the page uses the short list", () => {
  const page = readFileSync(fileURLToPath(new URL("../app/pricing/page.tsx", import.meta.url)), "utf8");
  assert.match(page, /pricingPageRows\(actionCosts\)\.map/);
});

test("Budget's summary on the switch matches what it makes", async () => {
  const { QUALITY_INFO } = await import(new URL("../lib/remix/qualityRules.ts", import.meta.url).href);
  assert.match(QUALITY_INFO.budget.summary, /slow/);
  assert.match(QUALITY_INFO.budget.summary, /720p/);
  assert.doesNotMatch(QUALITY_INFO.budget.summary, /quickest|480p/);
});

test("the reference-video line is left out until a price is set", () => {
  const rows = pricingPageRows([row("remix_reference_video_second", 0), row("remix_project_video_480p_5s", 20)]);
  assert.ok(!rows.some((r: { id: string }) => r.id === "remix-reference-video"));
});
