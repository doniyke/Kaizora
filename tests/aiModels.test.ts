import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const { activeModel, AI_MODELS, FALLBACK_TIER, isValidModelId, MODEL_TIERS, modelSettingKey, modelTierOf, roomToThink, TIER_ORDER } =
  await import(new URL("../lib/ai/modelTiers.ts", import.meta.url).href);
const { hasPrice, modelLabel, priceFor, PRICED_MODELS, priceSummary } = await import(
  new URL("../lib/ai/modelPricing.ts", import.meta.url).href
);

const pro31 = "gemini-3.1-pro-preview";

test("a tier name is recognized, with or without the SDK's models/ prefix", () => {
  assert.equal(modelTierOf(AI_MODELS.pro), "pro");
  assert.equal(modelTierOf(`models/${AI_MODELS.lite}`), "lite");
  assert.equal(modelTierOf(pro31), null);
  assert.equal(modelTierOf("gemini-4-argon"), null);
});

test("a tier runs on the saved model, and on its default when there's no usable one", () => {
  assert.equal(activeModel("pro", {}), pro31);
  assert.equal(activeModel("pro", { pro: "gemini-4-argon" }), "gemini-4-argon");
  assert.equal(activeModel("pro", { pro: null }), pro31);
  assert.equal(activeModel("pro", { flash: "gemini-3.8-flash" }), pro31);
  // A bad row must not reach a request URL.
  assert.equal(activeModel("pro", { pro: "../../evil" }), pro31);
  assert.equal(activeModel("pro", { pro: AI_MODELS.flash }), pro31);
});

test("today's defaults don't change until an admin changes them", () => {
  assert.equal(MODEL_TIERS.pro.defaultModel, pro31);
  assert.equal(MODEL_TIERS.flash.defaultModel, "gemini-3-flash-preview");
  assert.equal(MODEL_TIERS.lite.defaultModel, "gemini-3.1-flash-lite");
});

test("only a model's own characters pass, because the id goes into a request URL", () => {
  for (const good of ["gemini-4-argon", "gemini-3.8-flash", "gemini-3.5-flash-lite", pro31]) {
    assert.equal(isValidModelId(good), true, good);
  }
  for (const bad of ["", "a", "Gemini-4", "gemini 4", "../gemini", "gemini/../../x", "gemini:generate", "gemini?x=1", "-gemini", "gemini-", null, 4, "x".repeat(81)]) {
    assert.equal(isValidModelId(bad), false, String(bad));
  }
  // A tier saved as a model would resolve to itself and reach Google.
  assert.equal(isValidModelId(AI_MODELS.pro), false);
});

test("fallbacks stay as they were: Pro and Flash-Lite cover each other, Flash has none", () => {
  assert.deepEqual(FALLBACK_TIER, { pro: "lite", flash: null, lite: "pro" });
});

test("each tier has its own setting", () => {
  assert.equal(new Set(TIER_ORDER.map(modelSettingKey)).size, 3);
  assert.equal(modelSettingKey("pro"), "ai_model_pro");
});

test("every default and suggested model has a price", () => {
  for (const tier of TIER_ORDER) {
    assert.equal(hasPrice(MODEL_TIERS[tier].defaultModel), true);
    assert.ok(MODEL_TIERS[tier].suggested.length > 0);
    for (const model of MODEL_TIERS[tier].suggested) assert.equal(hasPrice(model), true, model);
  }
});

test("Neon and Hydrogen are the recommended pair, Carbon is not offered, and all three stay priced", () => {
  // Charles 2026-11-26 on staging: Carbon failed its test call and missed lip sync; "Best combo is Neon and Hydrogen".
  assert.deepEqual(MODEL_TIERS.pro.suggested, ["gemini-4-neon", "gemini-4-argon"], "Argon one click away, to compare (Charles 11-27)");
  assert.deepEqual(MODEL_TIERS.flash.suggested, ["gemini-4-hydrogen"]);
  const at = (model: string, day: string) => {
    const p = priceFor(model, new Date(`${day}T12:00:00Z`));
    return [p.inputText, p.output];
  };
  assert.deepEqual(at("gemini-4-carbon", "2026-11-30"), [2, 10]);
  assert.deepEqual(at("gemini-4-carbon", "2026-12-01"), [4, 20]);
  assert.deepEqual(at("gemini-4-neon", "2027-01-01"), [3, 15]);
  assert.deepEqual(at("gemini-4-hydrogen", "2027-01-01"), [1.5, 7.5]);
});

test("Flash-Lite and 3 Flash are priced as themselves", () => {
  // These rates used to sit under Flash-Lite, doubling its logged cost, and 3 Flash fell through to Pro.
  assert.deepEqual(
    [priceFor("gemini-3.1-flash-lite").inputText, priceFor("gemini-3.1-flash-lite").inputAudio, priceFor("gemini-3.1-flash-lite").output],
    [0.25, 0.5, 1.5],
  );
  assert.deepEqual(
    [priceFor("gemini-3-flash-preview").inputText, priceFor("gemini-3-flash-preview").inputAudio, priceFor("gemini-3-flash-preview").output],
    [0.5, 1, 3],
  );
});

test("announced price changes start on their day", () => {
  assert.equal(priceFor("gemini-4-argon", new Date("2026-11-30T23:59:59Z")).output, 10);
  assert.equal(priceFor("gemini-4-argon", new Date("2026-12-01T00:00:00Z")).output, 20);
  assert.equal(priceFor("gemini-3.8-flash", new Date("2026-12-31T23:59:59Z")).inputText, 0.75);
  assert.equal(priceFor("gemini-3.8-flash", new Date("2027-01-01T00:00:00Z")).inputText, 1.5);
});

test("cached input is priced as Google lists it", () => {
  assert.equal(priceFor("gemini-4-argon", new Date("2026-11-06")).cachedInput, 0.1);
  assert.equal(priceFor("gemini-4-argon", new Date("2026-12-01")).cachedInput, 0.2);
  assert.equal(priceFor("gemini-3.8-flash", new Date("2026-11-06")).cachedInput, 0.075);
  assert.equal(priceFor("gemini-3.8-flash", new Date("2027-01-01")).cachedInput, 0.15);
  assert.equal(priceFor("gemini-3.5-flash-lite").cachedInput, 0.03);
  assert.equal(priceFor("gemini-3.1-flash-lite").cachedInput, 0.025);
});

test("the summary shows the price now and the next one", () => {
  assert.equal(priceSummary("gemini-4-argon", new Date("2026-11-06")), "$2 / $10, then $4 / $20 from 2026-12-01");
  assert.equal(priceSummary("gemini-4-argon", new Date("2026-12-02")), "$4 / $20");
  assert.equal(priceSummary("gemini-3.1-flash-lite"), "$0.25 / $1.5");
  assert.equal(priceSummary("gemini-99"), null);
});

test("vertex-logged names and the 3.1 Pro long-prompt tier still price correctly", () => {
  assert.equal(priceFor(`vertex:${pro31}`).output, 12);
  assert.equal(priceFor(`models/${pro31}`).highThreshold, 200_000);
  assert.equal(modelLabel("vertex:gemini-4-argon"), "Gemini 4 Argon");
});

test("an unknown model is estimated, never free", () => {
  assert.equal(hasPrice("gemini-99"), false);
  assert.equal(priceFor("gemini-99").output, 12);
  assert.equal(modelLabel("gemini-99"), "gemini-99");
  assert.ok(PRICED_MODELS.includes("gemini-4-argon"));
});

test("no file names a tiered model directly: call sites ask for a tier", () => {
  const allowed = new Set(["lib/ai/modelTiers.ts", "lib/ai/modelPricing.ts"]);
  const pattern = /gemini-3(\.1)?-(pro-preview|flash-preview|flash-lite)\b/;
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(entry) && !allowed.has(path) && pattern.test(readFileSync(path, "utf8"))) offenders.push(path);
    }
  };
  ["app", "lib", "scripts"].forEach(walk);
  assert.deepEqual(offenders, []);
});

test("the studio's calls leave room for a thinking Pro model", () => {
  // On staging (11-26) Neon thought ~3,000–3,900 tokens a call; Argon, whose caps these were, barely did.
  // Thinking counts against maxOutputTokens, so a 1,500 cap would cut the check's answer off.
  for (const file of ["agentChat", "consistency", "dna", "promptDirector"]) {
    const source = readFileSync(join("lib/remix", `${file}.ts`), "utf8");
    for (const m of source.matchAll(/maxOutputTokens:\s*([^,}\n]+)/g)) {
      const value = m[1].trim();
      assert.ok(value === "THINKING_MODEL_MAX_OUTPUT_TOKENS" || Number(value) >= 8192, `${file}: maxOutputTokens ${value}`);
    }
  }
});

test("every Pro call leaves room to think, whatever cap it was written with", () => {
  // Create Asset's analysis on staging, 11-30: capped at 1,500, Neon thought for 1,500 and wrote nothing.
  assert.deepEqual(roomToThink(AI_MODELS.pro, { maxOutputTokens: 1500, temperature: 0.7 }), { maxOutputTokens: 8192, temperature: 0.7 });
  assert.deepEqual(roomToThink(`models/${AI_MODELS.pro}`, { maxOutputTokens: 400 }), { maxOutputTokens: 8192 });
  assert.deepEqual(roomToThink(AI_MODELS.pro, { maxOutputTokens: 16000 }), { maxOutputTokens: 16000 }, "a higher cap stays");
  assert.deepEqual(roomToThink(AI_MODELS.pro, { temperature: 0 }), { temperature: 0 }, "no cap: none is added");
  assert.deepEqual(roomToThink(AI_MODELS.lite, { maxOutputTokens: 150 }), { maxOutputTokens: 150 }, "quick replies stay short");
  assert.equal(roomToThink(AI_MODELS.pro, undefined), undefined);
  for (const file of ["vertex", "gemini"]) assert.match(readFileSync(`lib/ai/${file}.ts`, "utf8"), /roomToThink\(/, file);
});

test("no Google model is fixed in code: the Remix Studio follows the admin setting too", () => {
  // Charles 2026-11-27: "Update to follow the admin settings" (the studio was fixed on gemini-4-argon).
  // A customer's own-model placeholder (modelGateway) is only an example in a form, never called.
  const allowed = new Set(["lib/ai/modelTiers.ts", "lib/ai/modelPricing.ts", "lib/ai/modelGateway.ts"]);
  const pattern = /"gemini-\d[\w.-]*"/;
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(entry) && !allowed.has(path) && pattern.test(readFileSync(path, "utf8"))) offenders.push(path);
    }
  };
  ["app", "lib", "scripts"].forEach(walk);
  assert.deepEqual(offenders, []);
});
