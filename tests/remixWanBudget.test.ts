// Charles 2026-11-14: "How do we know which image Wan gets. We're sending video clips as well for
// reference." / "Budget is still using Kling when the video is sent with the image."
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const edit = await import(new URL("../lib/remix/videoEditRules.ts", import.meta.url).href);
const meta = await import(new URL("../lib/remix/metadataRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

const clip = (seconds: number) => ({ id: "v", role: "motion", media: "video", position: 9, url: "https://clip", durationSeconds: seconds });
const plan = (refs: object[], seconds = 10, quality = "budget") =>
  edit.buildEditPlan({ instruction: "Swap the person, keep her pink outfit", change: {}, keep: [], output: { duration: 15, resolution: "480p", quality } }, [...refs, clip(seconds)], clip(seconds));
const person = { id: "p1", role: "character", media: "image", position: 0, url: "https://fatima", dna: { name: "Fatima" } };
const place = { id: "e1", role: "environment", media: "image", position: 1, url: "https://studio" };
const product = { id: "g1", role: "product", media: "image", position: 2, url: "https://gloss", dna: { name: "Lip gloss" } };

test("a Wan edit is ONE request with its length sent: up to 10 s (Charles 2026-11-14: 5 s parts, several requests)", () => {
  assert.equal(edit.wanEditSeconds(10), 10);
  assert.equal(edit.wanEditSeconds(12), 10, "a 12 s clip: its first 10 s");
  assert.equal(edit.wanEditSeconds(7.6), 8);
  assert.equal(edit.wanEditSeconds(1), 2, "Wan's shortest");
  const p = plan([person], 12);
  assert.deepEqual(edit.editModelsFor("budget", p), ["wan", "kling"], "Charles's 12 s clip: Wan, not Kling");
  assert.match(edit.budgetEditNote("budget", p, { usedWan: true, wanFailed: false })!, /the first 10 s of your 12 s clip were edited\. Choose Standard for the whole clip\./);
  assert.equal(edit.budgetEditNote("budget", plan([person], 10), { usedWan: true, wanFailed: false }), null);
});

test("a person and a place photo: Wan gets the person, and the creator is told the place photo was left out", () => {
  const p = plan([person, place]);
  assert.equal(p.leadImage, "https://fatima");
  assert.equal(p.leadId, "p1");
  assert.deepEqual(edit.editModelsFor("budget", p), ["wan", "kling"]);
  assert.match(edit.budgetEditNote("budget", p, { usedWan: true, wanFailed: false })!, /^Budget edits use one picture: your place or style photo was not used\. Choose Standard to use them too\./);
  const prompt = edit.wanEditPrompt(p);
  assert.doesNotMatch(prompt, /@/);
  assert.doesNotMatch(prompt, /place to match/, "the place photo isn't sent to Wan, so its line is left out");
});

test("only a place photo: that photo is Wan's one picture", () => {
  const p = plan([place]);
  assert.equal(p.leadImage, "https://studio");
  assert.equal(p.leadId, "e1");
  assert.equal(edit.budgetEditNote("budget", p, { usedWan: true, wanFailed: false }), null, "nothing left out");
  assert.doesNotMatch(edit.wanEditPrompt(p), /@/);
});

test("two subjects still need Kling, and Budget says why (no model names to the creator)", () => {
  const p = plan([person, product]);
  assert.deepEqual(edit.editModelsFor("budget", p), ["kling"]);
  const note = edit.budgetEditNote("budget", p, { usedWan: false, wanFailed: false })!;
  assert.match(note, /This edit has 2 people or products and Budget edits take one picture, so the Standard edit made it, at no extra charge\./);
  assert.doesNotMatch(note, /Wan|Kling/);
  assert.match(edit.budgetEditNote("budget", plan([person]), { usedWan: false, wanFailed: true })!, /The Budget edit couldn't handle this clip/);
  assert.equal(edit.budgetEditNote("standard", p, { usedWan: false, wanFailed: false }), null, "only Budget explains itself");
});

test("each result records the pictures it was given; no model names on screen", () => {
  assert.deepEqual(meta.madeOf({ made: { model: "fal-ai/wan/v2.7/edit-video", pictureIds: ["p1"], note: "x" } }), { model: "fal-ai/wan/v2.7/edit-video", pictureIds: ["p1"], note: "x" });
  assert.equal(meta.madeOf({ fallback_from: [] }), null);
  assert.equal(meta.madeOf(null), null);
  const gen = read("../lib/remix/falVideoGenerator.ts");
  assert.match(gen, /pictureIds: usedWan \? \(plan\.leadId \? \[plan\.leadId\] : \[\]\) : \[\.\.\.\(plan\.elementIds \?\? \[\]\), \.\.\.\(plan\.imageIds \?\? \[\]\)\]/);
  assert.match(gen, /\{ \.\.\.input, video_url: pieceUrl, duration: seconds \}, "clip"/, "one request, its length sent");
  assert.doesNotMatch(gen, /wanSegments/);
  const worker = read("../lib/remix/worker.ts");
  assert.match(worker, /if \(r\.made\) madeByUrl\.set\(r\.outputUrl, r\.made\);/);
  // Charles 2026-11-14: "Not sure if I want the user to see which models" (he checks fal's logs).
  const versions = read("../lib/remix/versions.ts");
  assert.doesNotMatch(versions, /model: made\.model/, "the model's name is never sent to the page");
  const canvas = read("../app/remix/studio/[projectId]/CanvasView.tsx");
  assert.match(canvas, /"Picture used:" : "Pictures used:"/);
  assert.doesNotMatch(canvas, /Model: \{detail\.generation/);
});

test("Wan 2.7 always gets the length (it makes 5 s without it)", () => {
  const gen = read("../lib/remix/falVideoGenerator.ts");
  assert.match(gen, /if \(model\.input === "wan27"\) \{[\s\S]*?duration: shot\.seconds,/);
  assert.match(gen, /resolution: output\.resolution === "1080p" \? "1080p" : "720p",/, "no 480p on Wan 2.7");
});
