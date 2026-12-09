// Charles 2026-11-23: "we currently only allow generation with elements and not without is that the best
// approach?" Davis: "Yes proceed - As long as it doesn't affect the current create with elements flow."
// A project with no elements is made from the words alone, on the same models' text-to-video and
// text-to-image endpoints. Anything with elements routes, prompts and checks exactly as before.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const mc = await import(new URL("../lib/remix/modelCatalog.ts", import.meta.url).href);
const bp = await import(new URL("../lib/remix/blueprintRules.ts", import.meta.url).href);
const { buildRemixPrompt } = await import(new URL("../lib/remix/promptBuilder.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

const person = { id: "a", role: "character", position: 0, media_type: "image", dna_status: "ready", dna: { subject: "woman", identity: { face: "oval face" }, text_and_logos: [] } };
const video = (extra: Record<string, unknown> = {}) => ({ type: "video", aspectRatio: "9:16", resolution: "720p", duration: 10, audio: true, ...extra });
const plan = (refs: unknown[], output: Record<string, unknown> = video(), keep: string[] = ["character_identity"]) =>
  bp.buildBlueprint(bp.blueprintInputSchema.parse({ instruction: "A woman unboxes a red sneaker in a sunny loft", keep, output }), refs);

test("a plan with no elements is made, with a note; nothing to keep or check against", () => {
  const r = plan([]);
  assert.equal(r.ok, true);
  assert.deepEqual(r.blueprint.sources, []);
  assert.deepEqual(r.blueprint.preserve, {});
  assert.deepEqual(r.blueprint.validationPlan, {});
  assert.deepEqual(r.blueprint.conflicts.map((c: { code: string; severity: string }) => [c.code, c.severity]), [["no_elements", "warning"]]);
  assert.match(bp.NO_ELEMENTS_NOTE, /made from your words alone/);
  assert.equal(bp.planFromWords(r.blueprint), true);
  // Pictures too; an audio remix still needs its track.
  assert.equal(plan([], { type: "image", aspectRatio: "1:1", resolution: "1K" }).ok, true);
  const audio = bp.buildBlueprint(bp.blueprintInputSchema.parse({ instruction: "x", output: { type: "audio" } }), []);
  assert.equal(audio.ok, false);
});

test("with elements, the plan is exactly as before", () => {
  const r = plan([person]);
  assert.equal(r.ok, true);
  assert.equal(r.blueprint.sources.length, 1);
  assert.deepEqual(r.blueprint.preserve, { character_identity: 100 });
  assert.ok(r.blueprint.validationPlan.character_identity);
  assert.ok(!r.blueprint.conflicts.some((c: { code: string }) => c.code === "no_elements"));
  assert.equal(bp.planFromWords(r.blueprint), false);
  // An older plan with no sources list is never taken for one with no elements.
  assert.equal(bp.planFromWords({}), false);
  assert.equal(bp.planFromWords(null), false);
});

const ids = (r: { ok: boolean; models?: Array<{ endpoint: string }> }) => (r.ok ? r.models!.map((m) => m.endpoint) : []);

test("no elements: each tier's own models, on their text-to-video endpoints", () => {
  const req = { aspectRatio: "9:16", resolution: "720p", duration: 10 };
  assert.deepEqual(ids(mc.routeTextVideoModels({ ...req, quality: "premium" })), ["bytedance/seedance-2.5/us/text-to-video", "bytedance/seedance-2.0/us/text-to-video"]);
  assert.deepEqual(ids(mc.routeTextVideoModels({ ...req, quality: "standard" })), ["kling/v4/text-to-video", "bytedance/seedance-2.0/us/text-to-video"]);
  assert.deepEqual(ids(mc.routeTextVideoModels({ ...req, quality: "budget", resolution: "480p" })), ["fal-ai/wan/v2.7/text-to-video", "alibaba/wan-3.0/text-to-video", "minimax/h3-max/text-to-video"]);
  // 20–30 s: Seedance 2.5 only, as with elements.
  assert.deepEqual(ids(mc.routeTextVideoModels({ ...req, duration: 25, quality: "budget" })), ["bytedance/seedance-2.5/us/text-to-video"]);
  // A seed only where the text endpoint takes one.
  const seeds = Object.fromEntries((mc.routeTextVideoModels({ ...req, quality: "budget", resolution: "480p" }) as { models: Array<{ endpoint: string; supportsSeed: boolean }> }).models.map((m) => [m.endpoint, m.supportsSeed]));
  assert.deepEqual(seeds, { "fal-ai/wan/v2.7/text-to-video": true, "alibaba/wan-3.0/text-to-video": true, "minimax/h3-max/text-to-video": true });
  assert.equal((mc.routeTextVideoModels({ ...req, quality: "premium" }) as { models: Array<{ supportsSeed: boolean }> }).models[0].supportsSeed, false);
});

test("with elements, the routes are untouched (reference models, and none without references)", () => {
  const req = { imageCount: 1, videoCount: 0, aspectRatio: "9:16", resolution: "720p", duration: 10 };
  assert.deepEqual(ids(mc.routeVideoModels({ ...req, quality: "premium" })), ["bytedance/seedance-2.5/reference-to-video", "bytedance/seedance-2.0/reference-to-video"]);
  assert.deepEqual(ids(mc.routeVideoModels({ ...req, quality: "standard" })), ["kling/v4/reference-to-video", "bytedance/seedance-2.0/reference-to-video"]);
  assert.equal(mc.routeVideoModels({ ...req, imageCount: 0 }).ok, false);
  assert.equal(mc.routeImageModels({ referenceCount: 0, aspectRatio: "1:1", resolution: "1K" }).ok, false);
  assert.deepEqual(ids(mc.routeImageModels({ referenceCount: 1, aspectRatio: "1:1", resolution: "2K" })), ["fal-ai/nano-banana-pro/edit", "google/nano-banana-2.1/edit"]);
  // The catalog's own entries keep their reference endpoints (the text ones are only handed out by the text routes).
  for (const m of mc.VIDEO_MODELS) assert.match(m.endpoint, /reference-to-video$/);
  for (const m of mc.IMAGE_MODELS) assert.match(m.endpoint, /\/edit$/);
});

test("no elements: pictures from the same image models' text-to-image endpoints", () => {
  assert.deepEqual(ids(mc.routeTextImageModels({ aspectRatio: "1:1", resolution: "2K" })), ["fal-ai/nano-banana-pro", "google/nano-banana-2.1"]);
  assert.deepEqual(ids(mc.routeTextImageModels({ aspectRatio: "1:1", resolution: "2K", quality: "budget" })), ["google/nano-banana-2.1", "fal-ai/nano-banana-pro"]);
});

test("every text endpoint has a price in the AI costs log", () => {
  const prices = read("../lib/ai/genUsage.ts");
  const endpoints = [...mc.VIDEO_MODELS, ...mc.IMAGE_MODELS].map((m: { textEndpoint?: string }) => m.textEndpoint).filter(Boolean);
  assert.equal(endpoints.length, 8);
  for (const e of endpoints) assert.ok(prices.includes(`"${e}": {`), `${e} priced`);
});

test("the prompt from words alone never mentions references it doesn't have", () => {
  const words = plan([]).blueprint;
  const p = buildRemixPrompt(words, [], null, "video", null);
  assert.match(p, /^Create one video from this description\./);
  assert.doesNotMatch(p, /reference/i);
  assert.match(p, /Direction: A woman unboxes a red sneaker/);
  assert.match(p, /unless the Direction asks for them/);
  const img = buildRemixPrompt(plan([], { type: "image", aspectRatio: "1:1", resolution: "1K" }).blueprint, [], null, "image", null);
  assert.match(img, /^Create one new image from this description\./);
  assert.doesNotMatch(img, /reference/i);
  // With elements: as before.
  const withRef = buildRemixPrompt(plan([person]).blueprint, [{ role: "character", position: 0, media: "image", dna: person.dna }], null, "video", null);
  assert.match(withRef, /^Create one video using the references\./);
  assert.match(withRef, /^References:$/m);
  assert.match(withRef, /Stay faithful to the references|Stay very close to the references|Treat the references as inspiration/);
});

test("the generators take the text route only when there are no references at all", () => {
  const image = read("../lib/remix/falImageGenerator.ts");
  assert.match(image, /const fromWords = request\.references\.length === 0;/);
  assert.match(image, /if \(pictures\.length === 0 && !fromWords\) throw/, "a video-only project asking for a picture still says so");
  assert.match(image, /\.\.\.\(fromWords \? \{\} : \{ image_urls: references\.map\(\(r\) => r\.url\) \}\)/);
  const videoGen = read("../lib/remix/falVideoGenerator.ts");
  // A clip continued from the last one is never made from words: it starts on that clip's last frame.
  assert.match(videoGen, /const fromWords = references\.length === 0 && !continuing;/);
  assert.match(videoGen, /const route = fromWords\s+\? routeTextVideoModels\(/);
  assert.match(videoGen, /const studio = !fromWords && shouldUseStudioVoice\(/, "no voice file to send: the model voices it");
});

test("the job and the worker follow the plan: no elements only when it was planned with none", () => {
  const jobs = read("../lib/remix/jobs.ts");
  assert.match(jobs, /await assertReferencesUsable\(userId, pid, planFromWords\(blueprint\.blueprint\)\);/);
  assert.match(jobs, /if \(fromWords\) return;\s+if \(!refs \|\| refs\.length === 0\) throw new ProjectError\(422, "Add at least one reference\."\);/, "a plan made with elements still needs them");
  assert.match(read("../lib/remix/worker.ts"), /const used = planFromWords\(blueprint\) \? \[\] : planned\.size \?/);
});

test("the agent makes it from the words, never asks for an element first", () => {
  const rules = read("../lib/remix/studioAgentRules.ts");
  assert.match(rules, /A project with no elements yet .*make it from the creator's words alone\. Call plan_remix as usual, never refuse and never ask for an element first\./);
});
