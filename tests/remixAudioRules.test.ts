import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const bp = await import(new URL("../lib/remix/blueprintRules.ts", import.meta.url).href);
const { remixOutputActionKey } = await import(new URL("../lib/remix/pricing.ts", import.meta.url).href);
const { aceStepEditMode, ACE_STEP_AUDIO_TO_AUDIO } = await import(new URL("../lib/remix/modelCatalog.ts", import.meta.url).href);
const { CREDIT_COST_FALLBACKS } = await import(new URL("../lib/creditPricing.ts", import.meta.url).href);

const song = { id: "s", role: "music", position: 0, media_type: "audio", dna_status: "ready", duration_seconds: 60, dna: {} };
const voice = (consent: string | null) => ({ id: "v", role: "voice", position: 0, media_type: "audio", dna_status: "ready", duration_seconds: 8, voice_consent: consent, dna: {} });
const img = { id: "i", role: "character", position: 1, media_type: "image", dna_status: "ready", dna: { identity: { face: "x" } } };
const parse = (o: Record<string, unknown>) => bp.blueprintInputSchema.parse(o);
const codes = (o: Record<string, unknown>, refs: unknown[]) => bp.detectConflicts(parse(o), refs).map((c: { code: string }) => c.code);

test("audio output has no picture settings", () => {
  assert.deepEqual(parse({ output: { type: "audio" } }).output, { type: "audio" });
  assert.equal(bp.blueprintInputSchema.safeParse({ output: { type: "audio", resolution: "720p" } }).success, false);
});

test("an audio remix: one source track, audio elements only", () => {
  const ok = { keep: ["melody"], change: { genre: "orchestral" }, output: { type: "audio" } };
  assert.deepEqual(codes(ok, [song]), []);
  assert.ok(codes(ok, []).includes("audio_needs_one_source"));
  assert.ok(codes(ok, [song, { ...song, id: "s2", position: 1 }]).includes("audio_needs_one_source"));
  assert.ok(codes(ok, [song, img]).includes("visual_reference_for_audio"));
  assert.ok(codes({ keep: ["face"], change: { genre: "jazz" }, output: { type: "audio" } }, [song]).includes("elements_do_not_fit_output"));
  assert.ok(codes({ keep: ["melody"], change: { location: "x" } }, [img]).includes("elements_do_not_fit_output"));
});

test("keeping vocals or lyrics while changing lyrics is a conflict", () => {
  assert.ok(codes({ keep: ["lyrics"], change: { lyrics: "new words" }, output: { type: "audio" } }, [song]).includes("keep_lyrics_vs_change_lyrics"));
  assert.ok(codes({ keep: ["vocals"], change: { lyrics: "new words" }, output: { type: "audio" } }, [song]).includes("keep_vocals_vs_change_lyrics"));
});

test("voice references need consent", () => {
  const o = { keep: ["vocals"], change: { genre: "lofi" }, output: { type: "audio" } };
  assert.ok(codes(o, [voice(null)]).includes("voice_consent_missing"));
  assert.ok(!codes(o, [voice("self")]).includes("voice_consent_missing"));
});

test("audio references: refused for images, allowed for video with a visual", () => {
  assert.ok(codes({ instruction: "x" }, [img, song]).includes("audio_reference_for_image"));
  const video = { instruction: "dance", output: { type: "video" } };
  const short = { ...song, duration_seconds: 10 };
  // 10s of audio in a default 5s video only warns that the end is cut.
  assert.deepEqual(codes(video, [img, { ...short, position: 1 }]), ["audio_longer_than_video"]);
  assert.ok(codes(video, [short]).includes("audio_needs_visual"));
  assert.ok(codes(video, [img, { ...song, position: 1 }]).includes("audio_reference_length"), "60s is over 15s");
  assert.ok(codes(video, [img, { ...short, position: 1, duration_seconds: null }]).includes("audio_length_unknown"));
});

test("audio elements are checked by listening; audio blueprints say so", () => {
  const r = bp.buildBlueprint(parse({ keep: ["melody", "vocals"], change: { genre: "jazz" }, output: { type: "audio" } }), [song]);
  assert.equal(r.ok, true);
  assert.equal(r.blueprint.validationPlan.melody, "gemini_audio");
  assert.match(r.blueprint.limitations.join(" "), /tempo and key are measured when stable; the result's are not checked/);
});

test("audio price and ACE-Step edit mode", () => {
  assert.equal(remixOutputActionKey({ type: "audio" }), "remix_project_audio");
  assert.equal(CREDIT_COST_FALLBACKS.remix_project_audio, 54, "10 before the repricing, × 5.4");
  assert.equal(aceStepEditMode({ lyrics: "new words" }), "lyrics");
  assert.equal(aceStepEditMode({ lyrics: "new words", genre: "rock" }), "remix");
  assert.equal(aceStepEditMode({ genre: "rock" }), "remix");
  assert.equal(ACE_STEP_AUDIO_TO_AUDIO.costUsdPerSecond, 0.0002);
});

test("planning loads each reference's voice consent, so a consented voice is not blocked", () => {
  const b = readFileSync(fileURLToPath(new URL("../lib/remix/blueprints.ts", import.meta.url)), "utf8");
  assert.match(b, /\.select\("id, role, position, media_type, duration_seconds, dna_status, dna, voice_consent"\)/);
});
