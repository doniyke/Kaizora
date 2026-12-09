import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const { routeImageModel, NANO_BANANA_PRO_EDIT } = await import(
  new URL("../lib/remix/modelCatalog.ts", import.meta.url).href
);
const { buildRemixPrompt, sourceImageFor } = await import(
  new URL("../lib/remix/promptBuilder.ts", import.meta.url).href
);
const { classifyProviderError } = await import(new URL("../lib/remix/providerErrors.ts", import.meta.url).href);
const { blueprintInputSchema, buildBlueprint } = await import(
  new URL("../lib/remix/blueprintRules.ts", import.meta.url).href
);

const character = { id: "a", role: "character", position: 0, media_type: "image", dna_status: "ready",
  dna: { subject: "woman", identity: { face: "oval face", hair: "long black wavy hair" }, wardrobe: ["leather jacket"], text_and_logos: [] } };
const product = { id: "b", role: "product", position: 1, media_type: "image", dna_status: "ready",
  dna: { subject: "perfume bottle", identity: {}, text_and_logos: ["ACME"] } };

function blueprint(input: Record<string, unknown>, refs = [character, product]) {
  const r = buildBlueprint(blueprintInputSchema.parse(input), refs);
  assert.equal(r.ok, true);
  return r.blueprint;
}

// ── Routing ─────────────────────────────────────────────────

test("routes a normal request to the verified multi-reference model", () => {
  const r = routeImageModel({ referenceCount: 3, aspectRatio: "16:9", resolution: "1K" });
  assert.equal(r.ok, true);
  assert.equal(r.model.endpoint, "fal-ai/nano-banana-pro/edit");
});

test("refuses instead of silently falling back", () => {
  assert.equal(routeImageModel({ referenceCount: 0, aspectRatio: "1:1", resolution: "1K" }).ok, false);
  const many = routeImageModel({ referenceCount: 15, aspectRatio: "1:1", resolution: "1K" });
  assert.equal(many.ok, false);
  assert.match(many.reason, /at most 14/);
  assert.equal(routeImageModel({ referenceCount: 1, aspectRatio: "7:3", resolution: "1K" }).ok, false);
});

test("catalog prices are the verified ones; unknown stays unknown", () => {
  assert.equal(NANO_BANANA_PRO_EDIT.costUsdByResolution["1K"], 0.15);
  assert.equal(NANO_BANANA_PRO_EDIT.costUsdByResolution["4K"], 0.3);
  assert.equal(NANO_BANANA_PRO_EDIT.costUsdByResolution["2K"], null);
});

// ── Prompt ──────────────────────────────────────────────────

test("kept elements point at the right reference image", () => {
  const refs = [product, character];
  assert.equal(sourceImageFor("face", refs), 2);
  assert.equal(sourceImageFor("product", refs), 1);
  assert.equal(sourceImageFor("logo", refs), 1);
});

test("the prompt carries references, keeps, changes, additions and direction", () => {
  const bp = blueprint({
    keep: ["face", "hair", "product"],
    change: { location: "Tokyo street", time_of_day: "night" },
    add: ["light rain"],
    instruction: "She walks holding the bottle.",
    fidelity: 85,
  });
  const p = buildRemixPrompt(bp, [character, product]);
  assert.match(p, /Image 1 \(character\): woman; long black wavy hair; leather jacket/);
  assert.match(p, /Image 2 \(product\): perfume bottle/);
  assert.match(p, /the face and facial features of the person from image 1/);
  assert.match(p, /the product's exact shape.* from image 2/);
  assert.match(p, /Location: Tokyo street/);
  assert.match(p, /Time of day: night/);
  assert.match(p, /- light rain/);
  assert.match(p, /Direction: She walks holding the bottle\./);
  assert.match(p, /Stay very close to the references/);
  assert.match(p, /re-light it to match the scene.*never a cut-out pasted onto a new background/);
  assert.match(p, /Do not add text, watermarks or logos/);
});

test("a correction retry stresses exactly the weak elements", () => {
  const bp = blueprint({ keep: ["face"], change: { location: "beach" } });
  const p = buildRemixPrompt(bp, [character, product], { strengthen: ["face", "not_an_element"] });
  assert.match(p, /previous attempt did not preserve the face and facial features of the person \(image 1\)/);
  assert.doesNotMatch(p, /not_an_element/);
});

test("keeping a logo lifts the no-text rule; fidelity wording follows the slider", () => {
  const withLogo = buildRemixPrompt(blueprint({ keep: ["logo"], change: { background: "marble" } }), [character, product]);
  assert.doesNotMatch(withLogo, /Do not add text/);
  const loose = buildRemixPrompt(blueprint({ change: { style: "anime" }, fidelity: 10 }), [character, product]);
  assert.match(loose, /Treat the references as inspiration/);
});

test("the prompt is capped in length", () => {
  const bp = blueprint({ instruction: "x".repeat(2000), add: Array(10).fill("y".repeat(200)), change: { location: "z".repeat(300) } });
  assert.ok(buildRemixPrompt(bp, [character, product]).length <= 4000);
});

// ── Provider errors ─────────────────────────────────────────

test("rate limits, outages and timeouts are retried", () => {
  assert.equal(classifyProviderError({ status: 429 }), "transient");
  assert.equal(classifyProviderError({ status: 503 }), "transient");
  assert.equal(classifyProviderError(new Error("Request timed out")), "transient");
  assert.equal(classifyProviderError(new Error("fetch failed")), "transient");
});

test("bad input and refused content are refunded, not retried", () => {
  assert.equal(classifyProviderError({ status: 422, message: "Unprocessable" }), "permanent");
  assert.equal(classifyProviderError({ status: 400 }), "permanent");
  assert.equal(classifyProviderError(new Error("blocked by content policy")), "permanent");
});

// ── Wiring ──────────────────────────────────────────────────

test("the generator sends references in order and refuses unroutable requests", () => {
  const src = readFileSync(fileURLToPath(new URL("../lib/remix/falImageGenerator.ts", import.meta.url)), "utf8");
  assert.match(src, /image_urls: references\.map\(\(r\) => r\.url\)/);
  assert.match(src, /if \(!route\.ok\) throw new PermanentRemixError\(route\.reason\)/);
  const gen = readFileSync(fileURLToPath(new URL("../lib/remix/generation.ts", import.meta.url)), "utf8");
  assert.match(gen, /process\.env\.FAL_AI_KEY \? falImageGenerator : null/);
});

// ── Pricing per resolution (superadmin-editable) and cost logging ──

const { remixImageActionKey } = await import(new URL("../lib/remix/pricing.ts", import.meta.url).href);
const { CREDIT_COST_FALLBACKS } = await import(new URL("../lib/creditPricing.ts", import.meta.url).href);

test("each output resolution has its own credit price key", () => {
  assert.equal(remixImageActionKey("1K"), "remix_image");
  assert.equal(remixImageActionKey("2K"), "remix_image_2k");
  assert.equal(remixImageActionKey("4K"), "remix_image_4k");
  assert.equal(remixImageActionKey(undefined), "remix_image");
  // Built-in prices are the margin list (lib/remix/marginRules.ts, Charles 2026-11-15).
  assert.equal(CREDIT_COST_FALLBACKS.remix_image_2k, 18);
  assert.equal(CREDIT_COST_FALLBACKS.remix_image_4k, 36);
});

test("the new price rows are seeded for superadmin to edit", () => {
  const sql = readFileSync(fileURLToPath(new URL("../supabase/migrations/20261029_remix_projects.sql", import.meta.url)), "utf8");
  assert.match(sql, /\('remix_image_2k', 'remix_image_2k', 20,/);
  assert.match(sql, /\('remix_image_4k', 'remix_image_4k', 40,/);
  assert.match(sql, /on conflict \(id\) do nothing;/);
});

test("generation cost reaches the AI-cost dashboard, 4K at double", () => {
  const usage = readFileSync(fileURLToPath(new URL("../lib/ai/genUsage.ts", import.meta.url)), "utf8");
  assert.match(usage, /"fal-ai\/nano-banana-pro\/edit": \{ provider: "fal", unit: "image", amount_usd: 0\.15,/);
  const gen = readFileSync(fileURLToPath(new URL("../lib/remix/falImageGenerator.ts", import.meta.url)), "utf8");
  assert.match(gen, /units: output\.resolution === "4K" \? 2 : 1/);
});
