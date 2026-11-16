// Sound-effect separation (§14 audio tools): a named sound split out of an
// audio result or reference, with the same rights checks as a remix.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const rules = await import(new URL("../lib/remix/sfxRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("the sound name: plain text, 2 to 80 characters, nothing else accepted", () => {
  assert.deepEqual(rules.sfxOptionsSchema.parse({ sound: "  dog\n\tbarking  " }), { sound: "dog barking" });
  for (const bad of [{}, { sound: "a" }, { sound: "x".repeat(81) }, { sound: " \u0000 " }, { sound: "rain", extra: 1 }, { sound: 5 }]) {
    assert.equal(rules.sfxOptionsSchema.safeParse(bad).success, false, JSON.stringify(bad));
  }
});

test("request and response of the separation model", () => {
  assert.equal(rules.SFX_MODEL, "fal-ai/sam-audio/separate");
  assert.deepEqual(rules.buildSamAudioInput("https://x/a.mp3", "rain"), { audio_url: "https://x/a.mp3", prompt: "rain", acceleration: "quality", output_format: "mp3" });
  assert.deepEqual(rules.parseSamAudioOutput({ target: { url: "https://f/t.mp3" }, residual: { url: "https://f/r.mp3" }, duration: 3 }), { ok: true, sound: "https://f/t.mp3", rest: "https://f/r.mp3" });
  for (const bad of [null, {}, { target: { url: "https://f/t.mp3" } }, { target: { url: "http://f/t.mp3" }, residual: { url: "https://f/r.mp3" } }]) {
    assert.equal(rules.parseSamAudioOutput(bad).ok, false);
  }
  assert.equal(rules.sfxFolder("u1", "ref-r1"), "u1/sfx/ref-r1");
  assert.match(rules.SFX_NOTE, /not regenerated/);
});

test("server: rights re-checked, one run at a time, refund on failure, price from the superadmin", () => {
  const s = read("../lib/remix/sfx.ts");
  assert.match(s, /const v = await stemSource\(userId, target, true\);/);
  assert.match(s, /takeStorageLock\(REMIX_OUTPUTS_BUCKET, folder, "\.lock"\)/);
  assert.match(s, /const cost = await getActionCost\(SFX_ACTION_KEY\)/);
  assert.match(s, /refundCreditReservation\(reservation\.reservationId, "remix sound separation failed"\)/);
  assert.match(s, /expectMedia\(buffer, "audio"\)/);
  assert.ok(s.indexOf("reserveCredits(") < s.indexOf("fal.subscribe("), "reserve before the paid call");
  assert.equal(read("../lib/creditPricing.ts").includes("remix_project_sfx_separation:"), false, "no built-in price");
  assert.match(read("../supabase/migrations/20261110_remix_sfx_price.sql"), /'remix_project_sfx_separation', 'remix_project_sfx_separation', 0,/);
});

test("routes require sign-in; panel on audio results and audio tracks", () => {
  for (const r of ["versions/[versionId]", "references/[refId]"]) {
    const route = read(`../app/api/remix/projects/[id]/${r}/sfx/route.ts`);
    assert.equal((route.match(/await requireRemixUser\(req\)/g) || []).length, 2, r);
  }
  assert.match(read("../app/remix/studio/[projectId]/CanvasView.tsx"), /\{tool === "sfx" && \(\s*<SfxBar/);
  assert.match(read("../app/remix/studio/[projectId]/ReferenceStack.tsx"), /<SfxBar endpoint=\{`\/api\/remix\/projects\/\$\{projectId\}\/references\/\$\{ref\.id\}\/sfx`\}/);
  assert.match(read("../app/remix/studio/[projectId]/SfxBar.tsx"), /credits=\{data\.credits\}/);
  assert.match(read("../app/remix/studio/[projectId]/ToolKit.tsx"), /onClick=\{\(\) => \(credits === 0 \? onRun\(\) : setConfirming\(true\)\)\}/, "free: one click; priced: confirm");
});
