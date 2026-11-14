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
  assert.match(c, /return rated\[SPEECH_ELEMENT\]\?\.verdict === "not_evaluated" \? \{\} : rated;/, "nobody speaking = no rating");
  assert.match(c, /const DOWNLOAD_TRIES = 3;/, "a dropped connection is retried");
});
