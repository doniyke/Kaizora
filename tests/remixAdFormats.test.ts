// Ad types (client request, 2026-11-07): the orchestration layer remixes the same
// files into UGC, DTC, testimonial, unboxing, problem → solution and before / after
// ads — by the agent (one or several types) or as a campaign set.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ad = await import(new URL("../lib/remix/adFormatRules.ts", import.meta.url).href);
const bp = await import(new URL("../lib/remix/blueprintRules.ts", import.meta.url).href);
const pb = await import(new URL("../lib/remix/promptBuilder.ts", import.meta.url).href);
const vr = await import(new URL("../lib/remix/versionRules.ts", import.meta.url).href);
const cr = await import(new URL("../lib/remix/campaignRules.ts", import.meta.url).href);
const sa = await import(new URL("../lib/remix/studioAgentRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

const product = { id: "p", role: "product", position: 0, media_type: "image", dna_status: "ready", dna: { identity: {}, text_and_logos: ["ACME"], style: "studio" } };
const input = (o: Record<string, unknown> = {}) => bp.blueprintInputSchema.parse(o);

test("six ad types, each a full recipe", () => {
  assert.deepEqual([...ad.AD_FORMATS], ["ugc", "dtc", "testimonial", "unboxing", "problem_solution", "before_after"]);
  for (const f of ad.AD_FORMATS) {
    const r = ad.AD_FORMAT_RECIPES[f];
    assert.ok(r.label && r.summary && r.direction.length > 80 && r.voiceTone, f);
    assert.ok(bp.VIDEO_DURATIONS.includes(r.video.duration), `${f}: a length on sale`);
  }
  assert.match(ad.adFormatDirection("ugc"), /handheld selfie/);
  assert.equal(ad.adFormatDirection("radio"), null);
});

test("the types are found in the creator's own words, in order", () => {
  assert.deepEqual(ad.detectAdFormats("Make a UGC ad and a DTC ad of this serum"), ["ugc", "dtc"]);
  assert.deepEqual(ad.detectAdFormats("before and after, then a problem/solution and an unboxing"), ["before_after", "problem_solution", "unboxing"]);
  assert.deepEqual(ad.detectAdFormats("a direct-to-consumer spot plus a customer testimonial"), ["dtc", "testimonial"]);
  assert.deepEqual(ad.detectAdFormats("make it brighter"), []);
});

test("the plan carries the ad type into the prompt, the limits and the next version", () => {
  const r = bp.buildBlueprint(input({ keep: ["product", "logo"], adFormat: "ugc", output: { type: "video" } }), [product]);
  assert.equal(r.ok, true);
  assert.equal(r.blueprint.adFormat, "ugc");
  assert.ok(r.blueprint.limitations.includes(ad.AD_FORMAT_NOTE));
  assert.match(pb.buildRemixPrompt(r.blueprint, [product], null, "video"), /UGC ad: looks filmed by a real customer/);
  assert.equal(vr.blueprintToInput(r.blueprint).adFormat, "ugc", "a new version of a UGC ad stays UGC");
  const plain = bp.buildBlueprint(input({ keep: ["product"], instruction: "on a marble table" }), [product]);
  assert.equal(plain.blueprint.adFormat, undefined);
  assert.doesNotMatch(pb.buildRemixPrompt(plain.blueprint, [product]), /ad: /);
  assert.throws(() => input({ adFormat: "radio" }));
});

test("the agent's plan uses the type's usual shape and length unless asked", () => {
  const ctx = { refs: [{ role: "product", media_type: "image", dna_status: "ready" }], mainShape: { width: 1600, height: 900 }, offeredLengths: {} };
  const ugc = sa.buildPlanInput({ instruction: "ad", output_type: "video", ad_format: "ugc" }, ctx);
  assert.equal(ugc.adFormat, "ugc");
  assert.equal(ugc.output.aspectRatio, "9:16", "vertical, not the photo's 16:9");
  assert.equal(ugc.output.duration, 15);
  assert.match(sa.planSummary(ugc), /^Premium · UGC ad · Video · 9:16 · 15 s/, "the quality first (none chosen = Premium)");
  const asked = sa.buildPlanInput({ instruction: "ad", output_type: "video", ad_format: "dtc", aspect_ratio: "16:9", duration_seconds: 5 }, ctx);
  assert.equal(asked.output.aspectRatio, "16:9");
  assert.equal(asked.output.duration, 5);
  const image = sa.buildPlanInput({ instruction: "ad", output_type: "image", ad_format: "dtc" }, ctx);
  assert.equal(image.output.aspectRatio, "4:5");
  const revise = sa.buildPlanInput({ instruction: "warmer" }, { ...ctx, base: { adFormat: "testimonial", output: { type: "video", aspectRatio: "9:16", duration: 15 } } });
  assert.equal(revise.adFormat, "testimonial", "kept when revising");
  const clip = sa.buildPlanInput({ instruction: "ad", ad_format: "ugc" }, { refs: [{ role: "motion", media_type: "video", dna_status: "ready", duration_seconds: 8 }], mainShape: null, offeredLengths: {} });
  assert.equal(clip.output.duration, 10, "a clip being remixed keeps its own length");
});

test("a campaign set can vary the ad type", () => {
  assert.ok(cr.CAMPAIGN_AXES.includes("ad_format"));
  const base = input({ keep: ["product"], output: { type: "video" } });
  const r = cr.expandCampaign(base, { name: "Launch", vary: "ad_format", values: ["UGC", "dtc", "Problem → Solution"] });
  assert.equal(r.ok, true);
  assert.deepEqual(r.inputs.map((i: { adFormat: string }) => i.adFormat), ["ugc", "dtc", "problem_solution"]);
  assert.equal(cr.campaignVersionLabel(r.inputs[2].campaign), "Launch · Problem → Solution");
  const bad = cr.expandCampaign(base, { name: "Launch", vary: "ad_format", values: ["UGC", "radio"] });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /radio is not an ad type/);
  assert.equal(cr.CAMPAIGN_SUGGESTIONS.advertiser.vary, "ad_format");
});

test("the agent makes one version per ad type, from the same files", () => {
  const decl = JSON.stringify(sa.studioAgentTools());
  assert.match(decl, /"ad_formats":\{"type":"ARRAY"/);
  assert.match(sa.buildStudioAgentSystemPrompt(), /pass them all in ONE plan_remix call/);
  const c = read("../lib/remix/agentChat.ts");
  assert.match(c, /const most = this\.oneVideo \|\| isFullBrief\(words\) \? 1 : CAMPAIGN_MAX_VARIANTS;/);
  assert.match(c, /const formats = \[\.\.\.new Set\(asked\.length \? asked : args\.revise_selected === true \? \[\] : detectAdFormats\(words\)\)\]\.slice\(0, most\);/);
  assert.match(c, /const campaign = \{ name: "Ad types", index: i \+ 1, total: formats\.length, vary: "ad_format", value: adFormatLabel\(f\) \};/);
});

test("an ad-type shortcut converts what is already typed instead of replacing it (Charles 2026-11-11)", () => {
  const ugc = "A 10-second UGC ad with my characters and products";
  const dtc = "A 10-second DTC ad with my characters and products";
  assert.equal(ad.adShortcutText("", ugc), ugc, "nothing typed: the shortcut's own request");
  assert.equal(ad.adShortcutText("she works out on the Max Out machine", ugc), "A 10-second UGC ad: she works out on the Max Out machine");
  assert.equal(ad.adShortcutText("A 10-second UGC ad: she works out on the Max Out machine", dtc), "A 10-second DTC ad: she works out on the Max Out machine", "another type swaps, never stacks");
  assert.equal(ad.adShortcutText(ugc, dtc), dtc, "a shortcut's own sentence is simply replaced");
  assert.equal(ad.adShortcutText("my gym ad", "Make all 6 ad types from my characters and products"), "Make all 6 ad types: my gym ad");
  assert.deepEqual(ad.detectAdFormats(ad.adShortcutText("she works out", ugc)), ["ugc"]);
});
