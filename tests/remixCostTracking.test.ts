// Every provider model the Remix code calls is priced for cost tracking and
// named on the superadmin AI-costs page, under the right provider. Found
// 2026-11-03: five tools logged nothing and fal models under google/ and
// topaz/ were filed as Replicate. This test scans the code, so a new model
// can't slip past again.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const usage = read("../lib/ai/genUsage.ts");
const page = read("../app/superadmin/ai-costs/page.tsx");

// Provider endpoints written in the Remix code (model ids, not URLs).
const remixDir = fileURLToPath(new URL("../lib/remix/", import.meta.url));
const ENDPOINT = /"((?:fal-ai|bytedance|google|topaz)\/[a-z0-9.\-/]+)"/g;
const endpoints = new Set<string>();
for (const file of readdirSync(remixDir).filter((f) => f.endsWith(".ts"))) {
  for (const m of readFileSync(remixDir + file, "utf8").matchAll(ENDPOINT)) endpoints.add(m[1]);
}

test("the scan finds the Remix models (sanity)", () => {
  for (const e of [
    "fal-ai/nano-banana-pro/edit",
    "google/nano-banana-2.1/edit",
    "bytedance/seedance-2.5/reference-to-video",
    "bytedance/seedance-2.0/reference-to-video",
    "fal-ai/ace-step/audio-to-audio",
    "fal-ai/demucs",
    "fal-ai/whisper",
    "fal-ai/elevenlabs/audio-isolation",
    "fal-ai/sam-audio/separate",
    "fal-ai/elevenlabs/dubbing",
    "fal-ai/elevenlabs/tts/eleven-v3",
  ]) {
    assert.ok(endpoints.has(e), e);
  }
});

test("every Remix model is priced for cost tracking (otherwise its runs are silently not logged)", () => {
  for (const e of endpoints) assert.ok(usage.includes(`"${e}": { provider: "fal"`), `${e} missing from MODEL_PRICES`);
});

test("every Remix model has a name and a price on the superadmin page, filed under fal", () => {
  for (const e of endpoints) {
    assert.match(page, new RegExp(`"${e.replace(/[/.]/g, "\\$&")}": \\{ name: "[^"]+", provider: "fal"`), `${e} label`);
    assert.match(page, new RegExp(`"${e.replace(/[/.]/g, "\\$&")}": \\{ price: "`), `${e} price`);
  }
  assert.match(page, /model\.startsWith\("google\/"\) \|\| model\.startsWith\("topaz\/"\)/, "fal-hosted namespaces are not filed as Replicate");
});

test("published prices, recorded exactly; narration is billed per 1,000 characters", () => {
  assert.match(usage, /"fal-ai\/elevenlabs\/audio-isolation": \{ provider: "fal", unit: "second", amount_usd: 0\.1 \/ 60,/);
  assert.match(usage, /"fal-ai\/sam-audio\/separate": \{ provider: "fal", unit: "second", amount_usd: 0\.05 \/ 30,/);
  assert.match(usage, /"fal-ai\/elevenlabs\/dubbing": \{ provider: "fal", unit: "second", amount_usd: 0\.6 \/ 60,/);
  assert.match(usage, /"fal-ai\/elevenlabs\/tts\/eleven-v3": \{ provider: "fal", unit: "kilo_character", amount_usd: 0\.1,/);
  assert.match(usage, /"fal-ai\/whisper": \{ provider: "fal", unit: "compute_second", amount_usd: 0,/);
  assert.match(usage, /case "kilo_character":\r?\n\s+units = meta\.units \?\? 0;/);
});

test("each tool logs its cost after a successful, settled run", () => {
  const cases: Array<[string, RegExp]> = [
    ["captions", /void logFalUsage\(CAPTIONS_MODEL, \{ user_id: userId, feature: CAPTIONS_ACTION_KEY, duration_seconds: seconds \}\);/],
    ["voiceCleanup", /void logFalUsage\(VOICE_CLEAN_MODEL, \{ user_id: userId, feature: VOICE_CLEAN_ACTION_KEY, duration_seconds: seconds \}\);/],
    ["sfx", /void logFalUsage\(SFX_MODEL, \{ user_id: userId, feature: SFX_ACTION_KEY, duration_seconds: seconds \}\);/],
    ["dubbing", /void logFalUsage\(DUB_MODEL, \{ user_id: userId, feature: DUB_ACTION_KEY, duration_seconds: Math\.ceil\(seconds \/ 60\) \* 60 \}\);/],
    ["narration", /void logFalUsage\(NARRATION_MODEL, \{ user_id: userId, feature: NARRATION_ACTION_KEY, units: parsed\.data\.script\.length \/ 1000 \}\);/],
  ];
  for (const [file, log] of cases) {
    const s = read(`../lib/remix/${file}.ts`);
    assert.match(s, log, file);
    assert.ok(s.indexOf("await settleCreditReservation(") < s.search(log), `${file}: logged only after the run succeeded and was settled`);
  }
});
