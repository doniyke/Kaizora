import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const cr = await import(new URL("../lib/remix/campaignRules.ts", import.meta.url).href);
const bp = await import(new URL("../lib/remix/blueprintRules.ts", import.meta.url).href);
const presets = await import(new URL("../lib/remix/presets.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

const base = bp.blueprintInputSchema.parse({
  keep: ["face", "clothing"],
  change: { location: "rooftop", camera: "medium shot" },
  output: { type: "image", aspectRatio: "4:5" },
  preset: "fashion",
});
const refs = [{ id: "a", role: "character", position: 0, media_type: "image", dna_status: "ready", dna: { identity: { face: "oval" } } }];

test("a set becomes one plan per value, varying only the chosen setting", () => {
  const r = cr.expandCampaign(base, { name: "Spring drop", vary: "camera", values: ["full body", "close-up", "back view"] });
  assert.equal(r.ok, true);
  assert.equal(r.inputs.length, 3);
  assert.deepEqual(r.inputs.map((i: { change: { camera: string } }) => i.change.camera), ["full body", "close-up", "back view"]);
  for (const [n, i] of r.inputs.entries()) {
    assert.equal(i.change.location, "rooftop", "other changes stay");
    assert.deepEqual(i.keep, ["face", "clothing"], "keeps stay");
    assert.deepEqual(i.campaign, { name: "Spring drop", index: n + 1, total: 3, vary: "camera", value: i.change.camera });
    // Every variant is a valid blueprint input and builds normally.
    const parsed = bp.blueprintInputSchema.parse(i);
    const built = bp.buildBlueprint(parsed, refs);
    assert.equal(built.ok, true);
    assert.equal(built.blueprint.campaign.value, i.change.camera);
    assert.equal(built.blueprint.modify.camera, i.change.camera);
  }
});

test("aspect-ratio sets change the output size and only allow real ratios", () => {
  const r = cr.expandCampaign(base, { name: "Socials", vary: "aspect_ratio", values: ["9:16", "1:1", "16:9"] });
  assert.equal(r.ok, true);
  assert.deepEqual(r.inputs.map((i: { output: { aspectRatio: string } }) => i.output.aspectRatio), ["9:16", "1:1", "16:9"]);
  assert.equal(r.inputs[0].change.camera, "medium shot");
  const bad = cr.expandCampaign(base, { name: "x", vary: "aspect_ratio", values: ["9:16", "7:3"] });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /7:3 is not an available image aspect ratio/);
});

test("refused: fewer than 2 or more than 6 variants, duplicates, audio, unknown settings", () => {
  const one = cr.expandCampaign(base, { name: "x", vary: "camera", values: ["close-up"] });
  assert.equal(one.ok, false);
  assert.match(one.error, /Add 2–6 variants/);
  assert.equal(cr.expandCampaign(base, { name: "x", vary: "camera", values: ["a", "b", "c", "d", "e", "f", "g"] }).ok, false);
  const dup = cr.expandCampaign(base, { name: "x", vary: "camera", values: ["Close-up", "close-up"] });
  assert.match(dup.error, /twice/);
  const audio = bp.blueprintInputSchema.parse({ output: { type: "audio" } });
  assert.match(cr.expandCampaign(audio, { name: "x", vary: "mood", values: ["sad", "happy"] }).error, /images and videos/);
  assert.match(cr.expandCampaign(base, { name: "x", vary: "genre", values: ["a", "b"] }).error, /visual setting/, "audio settings can not be varied");
  assert.equal(cr.expandCampaign(base, { name: "", vary: "camera", values: ["a", "b"] }).ok, false);
});

test("the campaign tag is validated on the server like the rest of the plan", () => {
  const tag = { name: "Set", index: 2, total: 3, vary: "camera", value: "close-up" };
  assert.equal(bp.blueprintInputSchema.safeParse({ campaign: tag }).success, true);
  assert.equal(bp.blueprintInputSchema.safeParse({ campaign: { ...tag, index: 4 } }).success, false, "index past the end");
  assert.equal(bp.blueprintInputSchema.safeParse({ campaign: { ...tag, total: 7 } }).success, false, "max 6");
  assert.equal(bp.blueprintInputSchema.safeParse({ campaign: { ...tag, extra: 1 } }).success, false, "strict");
});

test("a plain run has no campaign tag; Make changes on a variant starts a single run", () => {
  const built = bp.buildBlueprint(base, refs);
  assert.equal("campaign" in built.blueprint, false);
  const vr = read("../lib/remix/versionRules.ts");
  const fn = vr.slice(vr.indexOf("export function blueprintToInput"), vr.indexOf("export function cleanVersionLabel"));
  assert.doesNotMatch(fn, /campaign/);
});

test("variant versions are named after the set; keys are unique per variant", () => {
  assert.equal(cr.campaignVersionLabel({ name: "Spring drop", index: 1, total: 2, vary: "camera", value: "close-up" }), "Spring drop · close-up");
  assert.equal(cr.campaignVersionLabel(undefined), null);
  assert.equal(cr.campaignVersionLabel({ name: "n".repeat(60), index: 1, total: 2, vary: "camera", value: "v".repeat(300) }).length, 80);
  assert.equal(cr.campaignJobKey("abc123abc123", 2), "abc123abc123-2");
  assert.notEqual(cr.campaignJobKey("k", 1), cr.campaignJobKey("k", 2));
  const worker = read("../lib/remix/worker.ts");
  assert.match(worker, /label: campaignVersionLabel\(blueprint\.campaign\)/);
  assert.match(read("../lib/remix/metadataRules.ts"), /campaign: bp\.campaign \?\? null/);
});

test("preset suggestions are valid sets, and presets no longer say campaign sets are unavailable", () => {
  for (const [id, s] of Object.entries(cr.CAMPAIGN_SUGGESTIONS) as Array<[string, { vary: string; values: string[] }]>) {
    const preset = presets.getPreset(id);
    assert.ok(preset, id);
    const input = bp.blueprintInputSchema.parse({ output: { type: preset.outputs.includes("image") ? "image" : "video" } });
    assert.equal(cr.expandCampaign(input, { name: "s", ...s }).ok, true, id);
  }
  assert.equal(cr.CAMPAIGN_SUGGESTIONS.fashion.values.length, 6, "fashion: full body, medium, close-up, back, walking, detail");
  const all = presets.PRESETS.flatMap((p: { unsupported: string[] }) => p.unsupported).join(" ");
  assert.doesNotMatch(all, /not available yet\.?"?$|campaign variant sets are not available|Multi-view sets are not available|One variant per run|One aspect ratio per run/);
});

test("studio: each variant is reviewed and costed, then started with its own key; partial starts are reported", () => {
  const ui = read("../app/remix/studio/[projectId]/IntentPanel.tsx");
  assert.match(ui, /Campaign set \(several variants at once\)/);
  assert.match(ui, /expandCampaign\(input,/);
  assert.match(ui, /credits in total/);
  assert.match(ui, /idempotencyKey: campaignJobKey\(plan\.key, i \+ 1\)/);
  assert.match(ui, /Started \$\{started\} of \$\{variants\.length\}/);
  assert.match(ui, /setVariants\(null\)/, "any edit clears the reviewed set");
  const page = read("../app/remix/studio/[projectId]/page.tsx");
  assert.match(page, /if \(activeJob && activeJob\.id !== jobId\) setJob\(activeJob\)/);
});
