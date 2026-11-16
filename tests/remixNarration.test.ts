// Narration (Vocalist/podcaster preset, §14 "narration ... only where
// supported"): a script read by an AI stock voice, added as a reference.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const rules = await import(new URL("../lib/remix/narrationRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("script, voice and language are checked; only stock voices", () => {
  assert.deepEqual(rules.narrationOptionsSchema.parse({ script: " Hello\u0007 there \n", voice: "Aria" }), { script: "Hello there", voice: "Aria", language: "auto" });
  for (const bad of [
    { script: "", voice: "Aria" },
    { script: "x".repeat(5001), voice: "Aria" },
    { script: "hi", voice: "My cloned voice" },
    { script: "hi", voice: "Aria", language: "xx" },
    { script: "hi", voice: "Aria", voice_id: "abc" },
  ]) {
    assert.equal(rules.narrationOptionsSchema.safeParse(bad).success, false, JSON.stringify(bad));
  }
});

test("request and response of the speech model", () => {
  assert.equal(rules.NARRATION_MODEL, "fal-ai/elevenlabs/tts/eleven-v3");
  assert.deepEqual(rules.buildNarrationInput({ script: "Hi", voice: "Aria", language: "auto" }), { text: "Hi", voice: "Aria" });
  assert.equal(rules.buildNarrationInput({ script: "Hola", voice: "Aria", language: "es" }).language_code, "es");
  assert.deepEqual(rules.parseNarrationOutput({ audio: { url: "https://f/a.mp3" } }), { ok: true, url: "https://f/a.mp3" });
  assert.equal(rules.parseNarrationOutput({ audio: { url: "http://f/a.mp3" } }).ok, false);
  assert.equal(rules.narrationPath("u1", "n1"), "u1/narration/n1.mp3", "inside the creator's own upload folder");
  assert.match(rules.NARRATION_NOTE, /stock voice/);
  assert.match(rules.NARRATION_NOTE, /own voice can't be used/);
});

test("server: room checked before charging; added with the upload checks; refund on failure; price from the superadmin", () => {
  const s = read("../lib/remix/narration.ts");
  assert.ok(s.indexOf("MAX_REFERENCES_PER_PROJECT") < s.indexOf("reserveCredits("), "a full project is refused before any charge");
  assert.ok(s.indexOf("reserveCredits(") < s.indexOf("fal.subscribe("), "reserve before the paid call");
  assert.match(s, /addReference\(userId, projectId, \{ storagePath: path, rightsConfirmed: true, role: "other" \}\)/);
  assert.match(s, /refundCreditReservation\(reservation\.reservationId, "remix narration failed"\)/);
  assert.match(s, /expectMedia\(buffer, "audio"\)/);
  assert.equal(read("../lib/creditPricing.ts").includes("remix_project_narration:"), false, "no built-in price");
  assert.match(read("../supabase/migrations/20261112_remix_narration_price.sql"), /'remix_project_narration', 'remix_project_narration', 0,/);
});

test("route requires sign-in; panel under the references; preset says stock voices only", () => {
  const route = read("../app/api/remix/projects/[id]/narration/route.ts");
  assert.equal((route.match(/await requireRemixUser\(req\)/g) || []).length, 2);
  assert.match(read("../app/remix/studio/[projectId]/page.tsx"), /<NarrationBar projectId=\{project\.id\} onAdded=/);
  assert.match(read("../app/remix/studio/[projectId]/NarrationBar.tsx"), /credits=\{info\.credits\}/);
  assert.match(read("../app/remix/studio/[projectId]/ToolKit.tsx"), /onClick=\{\(\) => \(credits === 0 \? onRun\(\) : setConfirming\(true\)\)\}/, "free: one click; priced: confirm");
  assert.match(read("../lib/remix/presets.ts"), /Narration from a script uses AI stock voices/);
});
