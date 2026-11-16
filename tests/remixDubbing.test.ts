// Dubbing (Vocalist/podcaster preset, §14): "translation/dubbing ... only
// where supported and consented". Voice consent is required on every request
// and stored next to each dub; no lip-sync, and the label says so.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const rules = await import(new URL("../lib/remix/dubRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("no dub without voice consent (the literal true) and a supported language", () => {
  assert.equal(rules.dubOptionsSchema.safeParse({ language: "es", voiceConsent: true }).success, true);
  for (const bad of [
    { language: "es" },
    { language: "es", voiceConsent: false },
    { language: "es", voiceConsent: "true" },
    { language: "xx", voiceConsent: true },
    { language: "es", voiceConsent: true, extra: 1 },
  ]) {
    assert.equal(rules.dubOptionsSchema.safeParse(bad).success, false, JSON.stringify(bad));
  }
});

test("requests: video dubs return video, audio dubs return audio", () => {
  assert.equal(rules.DUB_MODEL, "fal-ai/elevenlabs/dubbing");
  assert.deepEqual(rules.buildDubInput("https://x/v.mp4", "video", "fr"), { video_url: "https://x/v.mp4", target_lang: "fr" });
  assert.deepEqual(rules.buildDubInput("https://x/a.mp3", "audio", "fr"), { audio_url: "https://x/a.mp3", target_lang: "fr" });
  assert.deepEqual(rules.parseDubOutput({ video: { url: "https://f/v.mp4" }, audio: { url: "https://f/a.mp3" } }, "video"), { ok: true, url: "https://f/v.mp4" });
  assert.deepEqual(rules.parseDubOutput({ audio: { url: "https://f/a.mp3" } }, "audio"), { ok: true, url: "https://f/a.mp3" });
  assert.equal(rules.parseDubOutput({ audio: { url: "https://f/a.mp3" } }, "video").ok, false, "a video dub must come back as video");
  assert.equal(rules.parseDubOutput({ audio: { url: "http://f/a.mp3" } }, "audio").ok, false);
});

test("files and the consent record", () => {
  assert.equal(rules.dubFileName("es", "video"), "es.mp4");
  assert.equal(rules.dubFileName("ja", "audio"), "ja.mp3");
  assert.deepEqual(rules.dubFromFile("es.mp4"), { language: "es", ext: "mp4" });
  for (const bad of ["es.json", "xx.mp4", ".lock-es", "es.wav"]) assert.equal(rules.dubFromFile(bad), null, bad);
  const rec = rules.consentRecord("u1", "es", new Date("2026-10-30T10:00:00Z"));
  assert.deepEqual(rec, { language: "es", voiceConsent: true, consentText: rules.DUB_CONSENT_TEXT, consentedBy: "u1", consentedAt: "2026-10-30T10:00:00.000Z", model: rules.DUB_MODEL });
  assert.match(rules.DUB_NOTE, /Lips are not re-synced/);
});

test("server: rights re-checked, consent stored, a dub without consent is never listed, refund on failure", () => {
  const s = read("../lib/remix/dubbing.ts");
  assert.match(s, /const v = await stemSource\(userId, target, true, "audio_or_video"\);/);
  assert.match(s, /if \(!dub \|\| !names\.has\(`\$\{dub\.language\}\.json`\)\) continue;/);
  assert.match(s, /consentRecord\(userId, language, new Date\(\)\)/);
  assert.match(s, /refundCreditReservation\(reservation\.reservationId, "remix dubbing failed"\)/);
  assert.match(s, /expectMedia\(buffer, v\.mediaType\)/);
  assert.ok(s.indexOf("reserveCredits(") < s.indexOf("fal.subscribe("), "reserve before the paid call");
  assert.equal(read("../lib/creditPricing.ts").includes("remix_project_dubbing:"), false, "no built-in price");
  assert.match(read("../supabase/migrations/20261111_remix_dubbing_price.sql"), /'remix_project_dubbing', 'remix_project_dubbing', 0,/);
  // Stems, cleanup and sound separation still take audio only.
  assert.match(read("../lib/remix/stems.ts"), /media: SourceMedia = "audio"/);
});

test("routes require sign-in; the button needs the consent box ticked", () => {
  for (const r of ["versions/[versionId]", "references/[refId]"]) {
    const route = read(`../app/api/remix/projects/[id]/${r}/dub/route.ts`);
    assert.equal((route.match(/await requireRemixUser\(req\)/g) || []).length, 2, r);
  }
  const bar = read("../app/remix/studio/[projectId]/DubBar.tsx");
  // The shared tool button (ToolKit.tsx) keeps it off while it runs, and until the voice is confirmed.
  assert.match(bar, /disabled=\{!consent \|\| done\}/);
  assert.match(bar, /body: \{ language, voiceConsent: true \}/);
  assert.match(read("../app/remix/studio/[projectId]/CanvasView.tsx"), /\{tool === "dub" && \(\s*<DubBar/);
  assert.match(read("../app/remix/studio/[projectId]/ReferenceStack.tsx"), /<DubBar endpoint=/);
});
