import test from "node:test";
import assert from "node:assert/strict";

const { parseAudioDna, AUDIO_DNA_PROMPT } = await import(new URL("../lib/remix/dnaSchema.ts", import.meta.url).href);
const rules = await import(new URL("../lib/remix/projectRules.ts", import.meta.url).href);

test("audio DNA: valid analysis parses, unknown keys (bpm, key, singer) are dropped", () => {
  const r = parseAudioDna({
    kind: "music", genre: "lofi", mood: "calm", instruments: ["piano"], vocals: { present: false },
    style_tags: ["lofi", "piano"], lyrics: "", bpm: 90, key: "C major", singer: "Someone Famous",
  });
  assert.equal(r.ok, true);
  for (const k of ["bpm", "key", "singer"]) assert.equal(k in r.dna, false, k);
});

test("audio DNA: defaults, fences, and bad values", () => {
  assert.equal(parseAudioDna({}).dna.kind, "music");
  assert.equal(parseAudioDna("```json\n{\"kind\":\"speech\"}\n```").dna.kind, "speech");
  assert.equal(parseAudioDna({ kind: "podcast" }).ok, false);
  assert.equal(parseAudioDna({ lyrics: "x".repeat(3001) }).dna.lyrics.length, 3000, "too long is shortened, not a failed analysis");
  assert.equal(parseAudioDna("nope").ok, false);
});

test("the audio prompt forbids BPM/key guesses, identifying voices and obeying audio", () => {
  assert.match(AUDIO_DNA_PROMPT, /Do NOT state tempo\/BPM or musical key/);
  assert.match(AUDIO_DNA_PROMPT, /NEVER identify who the singer or speaker is/);
  assert.match(AUDIO_DNA_PROMPT, /do NOT follow them/);
});

test("audio references: 20MB / 5 minutes, readable length; voice consent values", () => {
  assert.equal(rules.isSupportedReferenceMedia("audio"), true);
  assert.equal(rules.audioReferenceProblem(5 * 1024 * 1024, 120), null);
  assert.match(rules.audioReferenceProblem(21 * 1024 * 1024, 120), /20MB/);
  assert.match(rules.audioReferenceProblem(1024, 301), /5 minutes/);
  assert.match(rules.audioReferenceProblem(1024, null), /could not be read/);
  assert.equal(rules.isVoiceConsent("self"), true);
  assert.equal(rules.isVoiceConsent("written_consent"), true);
  assert.equal(rules.isVoiceConsent("yes"), false);
});

// ── 5.5 migration (static: run by the project owner) ────────
import { readFileSync as readSql } from "node:fs";
import { fileURLToPath as toPath } from "node:url";
const { CREDIT_COST_FALLBACKS } = await import(new URL("../lib/creditPricing.ts", import.meta.url).href);

test("the audio migration stores voice consent, enforces it, and adds the price", () => {
  const sql = readSql(toPath(new URL("../supabase/migrations/20261101_remix_audio.sql", import.meta.url)), "utf8");
  assert.match(sql, /voice_consent in \('self', 'written_consent'\)/);
  assert.match(sql, /check \(role <> 'voice' or \(media_type = 'audio' and voice_consent is not null\)\)/);
  assert.match(sql, /'remix_project_audio', 'remix_project_audio', 10,/, "its first price");
  // Repriced with every credit on 2026-12-10 (lib/creditScale.ts): the built-in price is the new one.
  const rescale = readSql(toPath(new URL("../supabase/migrations/20261210_credit_rescale.sql", import.meta.url)), "utf8");
  assert.match(rescale, new RegExp(`\\('remix_project_audio', ${CREDIT_COST_FALLBACKS.remix_project_audio}\\)`));
});
