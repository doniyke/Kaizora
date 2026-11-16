// Voice cleanup (Vocalist/podcaster preset, §14): AI voice isolation of an
// audio result or reference, with the same rights checks as a remix.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const rules = await import(new URL("../lib/remix/voiceCleanRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("request and response of the isolation model", () => {
  assert.equal(rules.VOICE_CLEAN_MODEL, "fal-ai/elevenlabs/audio-isolation");
  assert.deepEqual(rules.buildIsolationInput("https://x/a.mp3"), { audio_url: "https://x/a.mp3" });
  assert.deepEqual(rules.parseIsolationOutput({ audio: { url: "https://fal.media/c.mp3" } }), { ok: true, url: "https://fal.media/c.mp3" });
  for (const bad of [null, {}, { audio: {} }, { audio: { url: "http://insecure/c.mp3" } }, { audio: { url: "file:///etc/passwd" } }]) {
    assert.equal(rules.parseIsolationOutput(bad).ok, false);
  }
});

test("cleaned voice is stored apart from stems, per result or reference", () => {
  assert.equal(rules.voiceCleanPath("u1", "v1"), "u1/voice/v1/voice-clean.mp3");
  assert.equal(rules.voiceCleanPath("u1", "ref-r1"), "u1/voice/ref-r1/voice-clean.mp3");
  assert.match(rules.VOICE_CLEAN_NOTE, /does not regenerate the voice/);
});

test("server: rights re-checked, made once, one run at a time, refund on failure, price from the superadmin", () => {
  const s = read("../lib/remix/voiceCleanup.ts");
  assert.match(s, /const v = await stemSource\(userId, target, true\);/, "rights checked like a remix");
  assert.match(s, /if \(existing\) return \{ url: existing, charged: 0/, "asking again is free");
  assert.match(s, /takeStorageLock\(REMIX_OUTPUTS_BUCKET, folder, "\.lock"\)/);
  assert.match(s, /const cost = await getActionCost\(VOICE_CLEAN_ACTION_KEY\)/);
  assert.match(s, /refundCreditReservation\(reservation\.reservationId, "remix voice cleanup failed"\)/);
  assert.match(s, /expectMedia\(buffer, "audio"\)/);
  assert.ok(s.indexOf("reserveCredits(") < s.indexOf("fal.subscribe("), "reserve before the paid call");
  assert.equal(read("../lib/creditPricing.ts").includes("remix_project_voice_cleanup:"), false, "no built-in price");
  assert.match(read("../supabase/migrations/20261109_remix_voice_cleanup_price.sql"), /'remix_project_voice_cleanup', 'remix_project_voice_cleanup', 0,/);
});

test("routes require sign-in; buttons on audio results and audio tracks", () => {
  for (const r of ["versions/[versionId]", "references/[refId]"]) {
    const route = read(`../app/api/remix/projects/[id]/${r}/voice-clean/route.ts`);
    assert.equal((route.match(/await requireRemixUser\(req\)/g) || []).length, 2, r);
  }
  assert.match(read("../app/remix/studio/[projectId]/CanvasView.tsx"), /\{tool === "voice" && \(\s*<VoiceCleanBar/);
  assert.match(read("../app/remix/studio/[projectId]/ReferenceStack.tsx"), /<VoiceCleanBar endpoint=\{`\/api\/remix\/projects\/\$\{projectId\}\/references\/\$\{ref\.id\}\/voice-clean`\}/);
  assert.match(read("../app/remix/studio/[projectId]/VoiceCleanBar.tsx"), /credits=\{data\.credits\}/);
  assert.match(read("../app/remix/studio/[projectId]/ToolKit.tsx"), /onClick=\{\(\) => \(credits === 0 \? onRun\(\) : setConfirming\(true\)\)\}/, "free: one click; priced: confirm");
});
