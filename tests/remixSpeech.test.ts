// Speech in generated videos (live test 2026-11-07: the UGC ad's last 5 s were invented words).
// The model gets exact words; the result is listened to; garbled speech gets a fresh take.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const cr = await import(new URL("../lib/remix/checkRules.ts", import.meta.url).href);
const corr = await import(new URL("../lib/remix/correction.ts", import.meta.url).href);
const bp = await import(new URL("../lib/remix/blueprintRules.ts", import.meta.url).href);
const pb = await import(new URL("../lib/remix/promptBuilder.ts", import.meta.url).href);
const sa = await import(new URL("../lib/remix/studioAgentRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

const person = { id: "a", role: "character", position: 0, media_type: "image", dna_status: "ready", dna: { identity: { face: "oval" } } };

test("the listening prompt rates real, clear words and knows the intended lines", () => {
  const p = cr.buildSpeechCheckPrompt("These are so comfy.");
  assert.match(p, /"speech_clarity": is all the speech made of real, clearly spoken words/);
  assert.match(p, /"major" = part of the speech is gibberish or invented words/);
  assert.match(p, /"not_visible" = nobody speaks/);
  assert.match(p, /meant to say: "These are so comfy\."/);
  assert.doesNotMatch(cr.buildSpeechCheckPrompt(null), /meant to say/);
});

test("garbled speech gets a fresh take; small slips and silence don't", () => {
  const r = (verdict: string, score: number) => ({ speech_clarity: { verdict, score } });
  assert.deepEqual(corr.glitchCorrection(r("weak", 50)), { strengthen: [], reseed: true, reason: "garbled speech" });
  assert.equal(corr.glitchCorrection(r("weak", 75))?.reason, "garbled speech");
  assert.equal(corr.glitchCorrection(r("pass", 90)), null);
  assert.equal(corr.glitchCorrection({}), null);
  assert.equal(corr.glitchCorrection({ motion_stability: { verdict: "weak", score: 50 }, ...r("weak", 50) })?.reason, "motion glitches");
});

test("the video is told the exact words, or to keep any speech to real words", () => {
  const withLines = bp.buildBlueprint(
    bp.blueprintInputSchema.parse({ keep: ["face"], instruction: "talks to camera", texts: [{ label: "Spoken lines", content: "Honestly, best coffee I've had." }], output: { type: "video" } }),
    [person],
  );
  const p = pb.buildRemixPrompt(withLines.blueprint, [person], null, "video");
  assert.match(p, /The person says exactly these words, clearly and naturally, once, with lips in sync: "Honestly, best coffee I've had\."\. After the last word, no more talking\./);
  const without = bp.buildBlueprint(bp.blueprintInputSchema.parse({ keep: ["face"], instruction: "walks", output: { type: "video" } }), [person]);
  assert.match(pb.buildRemixPrompt(without.blueprint, [person], null, "video"), /never mumbled or invented words/);
  assert.match(without.blueprint.limitations.join(" "), /Speech is listened to and garbled words are shown in the rating/);
});

test("the agent writes the words for a talking video, sized to its length", () => {
  const ctx = { refs: [{ role: "character", media_type: "image", dna_status: "ready" }], mainShape: null, offeredLengths: {} };
  const plan = sa.buildPlanInput({ instruction: "UGC", output_type: "video", spoken_lines: "Check these out. So comfy!" }, ctx);
  assert.deepEqual(plan.texts, [{ label: "Spoken lines", content: "Check these out. So comfy!" }]);
  const again = sa.buildPlanInput({ instruction: "warmer", spoken_lines: "New line." }, { ...ctx, base: { texts: [{ label: "Spoken lines", content: "Old line." }, { label: "Slogan", content: "Go." }], output: { type: "video" } } });
  assert.deepEqual(again.texts, [{ label: "Slogan", content: "Go." }, { label: "Spoken lines", content: "New line." }], "a new version replaces the words");
  assert.deepEqual(sa.buildPlanInput({ instruction: "x", output_type: "image", spoken_lines: "hi" }, ctx).texts, [], "images have no speech");
  assert.match(JSON.stringify(sa.studioAgentTools()), /"spoken_lines":\{"type":"STRING"/);
  assert.match(sa.buildStudioAgentSystemPrompt(), /write the exact words in spoken_lines/);
});

test("wiring: the video's own speech is listened to, not a laid track or an edit's original sound", () => {
  const c = read("../lib/remix/consistency.ts");
  assert.match(c, /const ownSound = isVideo && outputVideo && \(input\.blueprint\.output as \{ audio\?: boolean \}\)\.audio !== false && !editRef && !refs\.some\(\(r\) => r\.media === "audio"\);/);
  assert.match(c, /if \(speechCheck\) results = \{ \.\.\.results, \.\.\.\(await speechCheck\) \};/);
  assert.match(c, /parseVisualAnswer\(result\.response\.text\(\), \[\.\.\.LISTENING_ELEMENTS\], "ai_listening_check", threshold\)/, "one listen, three ratings");
  assert.match(c, /Object\.entries\(rated\)\.filter\(\(\[, r\]\) => r\.verdict !== "not_evaluated"\)/, "nothing to rate (nobody speaks, no sound) = no rating");
  assert.match(c, /const DOWNLOAD_TRIES = 3;/, "a dropped connection is retried");
});

test("Charles 2026-11-17: the listening check also rates voice consistency and the volume", () => {
  assert.deepEqual(cr.LISTENING_ELEMENTS, ["speech_clarity", "voice_consistency", "sound_levels"]);
  const p = cr.buildSpeechCheckPrompt(null);
  assert.match(p, /"voice_consistency": does each speaker keep one consistent voice from start to end/);
  assert.match(p, /"major" = it turns into a clearly different voice, or most of it sounds robotic/);
  assert.match(p, /"sound_levels": is the volume right for an ad: speech easy to hear over music and effects/);
  assert.match(p, /no sudden jumps or drops in volume/);
  // Parsed like the other ratings; "nobody speaks" leaves the voice unrated, the volume still rated.
  const answer = JSON.stringify({ checks: [
    { element: "speech_clarity", difference: "not_visible", reason: "music only" },
    { element: "voice_consistency", difference: "not_visible", reason: "music only" },
    { element: "sound_levels", difference: "major", reason: "the music clips" },
  ] });
  const rated = cr.parseVisualAnswer(answer, cr.LISTENING_ELEMENTS, "ai_listening_check", 80);
  assert.equal(rated.voice_consistency.verdict, "not_evaluated");
  assert.equal(rated.sound_levels.verdict, "weak");
  // A voice that changes gets a fresh take, like garbled words.
  assert.equal(corr.glitchCorrection({ voice_consistency: { verdict: "weak", score: 50 } })?.reason, "a changing voice");
  assert.equal(corr.glitchCorrection({ voice_consistency: { verdict: "pass", score: 90 } }), null);
});

test("Charles 2026-11-17: the model's own voice by default; the studio voice is the creator's (or the fix's) choice", () => {
  const ctx = { refs: [{ role: "character", media_type: "image", dna_status: "ready" }], mainShape: null, offeredLengths: {} };
  const plain = sa.buildPlanInput({ instruction: "UGC", output_type: "video" }, ctx);
  assert.equal(plain.output.voice, undefined, "the video model speaks");
  assert.equal(sa.buildPlanInput({ instruction: "UGC", output_type: "video", voice: "studio" }, ctx).output.voice, "studio", "the agent fixing a weak voice");
  assert.equal(sa.buildPlanInput({ instruction: "UGC", output_type: "video" }, { ...ctx, prefs: { voice: "studio" } }).output.voice, "studio", "the switch under the prompt");
  const base = { output: { type: "video", voice: "studio" } };
  assert.equal(sa.buildPlanInput({ instruction: "warmer" }, { ...ctx, base }).output.voice, "studio", "kept for the next version");
  assert.equal(sa.buildPlanInput({ instruction: "warmer" }, { ...ctx, base, prefs: { voice: "model" } }).output.voice, undefined, "switched back to the model");
  assert.equal(sa.buildPlanInput({ instruction: "x", output_type: "image", voice: "studio" }, ctx).output.voice, undefined, "images have no voice");
  // The blueprint keeps it, for videos only.
  const out = bp.blueprintInputSchema.parse({ instruction: "x", output: { type: "video", voice: "studio" } }).output;
  assert.equal(bp.buildBlueprint(bp.blueprintInputSchema.parse({ keep: ["face"], instruction: "x", output: { type: "video", voice: "studio" } }), [person]).blueprint.output.voice, "studio");
  assert.ok(out);
  assert.equal(bp.blueprintInputSchema.safeParse({ instruction: "x", output: { type: "image", voice: "studio" } }).success, false);
  assert.match(JSON.stringify(sa.studioAgentTools()), /"voice":\{"type":"STRING"[^}]*"enum":\["studio","model"\]/);
  assert.match(sa.buildStudioAgentSystemPrompt(), /Fixing the sound: [^\n]*speech_clarity, voice_consistency or sound_levels[^\n]*voice=studio/);
  // The generator only makes a studio voice when it was chosen.
  assert.match(read("../lib/remix/falVideoGenerator.ts"), /shouldUseStudioVoice\(\{ audio: output\.audio, sound: output\.sound, voice: output\.voice,/);
  // The switch under the prompt.
  const prompt = read("../app/remix/studio/[projectId]/AgentPrompt.tsx");
  assert.match(prompt, /label="Voice"[\s\S]{0,400}value: "studio" as const, label: "Studio voice"/);
});

test("Charles 2026-11-17: \"Use Kling as the default for standard\": a talking video on Standard is made by Kling", async () => {
  const cat = await import(new URL("../lib/remix/modelCatalog.ts", import.meta.url).href);
  const req = { imageCount: 2, videoCount: 0, aspectRatio: "9:16", resolution: "720p", duration: 15, quality: "standard" };
  // No studio voice track by default, so Kling (which takes no audio) comes first.
  assert.equal(cat.routeVideoModels(req).models[0].id, "kling-4-reference-to-video");
  // A voice track (the studio voice, or the creator's own) needs a model that takes one.
  assert.equal(cat.routeVideoModels({ ...req, audioCount: 1, audioSeconds: 15 }).models[0].id.startsWith("seedance"), true);
});
