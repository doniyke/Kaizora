import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const bp = await import(new URL("../lib/remix/blueprintRules.ts", import.meta.url).href);
const { buildAceStepInput, originalTagsFor, QUALITY_TAGS } = await import(new URL("../lib/remix/audioPrompt.ts", import.meta.url).href);
const { buildListeningCheckPrompt } = await import(new URL("../lib/remix/checkRules.ts", import.meta.url).href);
const { buildRemixPrompt, referenceLabel } = await import(new URL("../lib/remix/promptBuilder.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

const song = { id: "s", role: "music", position: 0, media_type: "audio", dna_status: "ready", duration_seconds: 60, dna: {} };
const dna = { genre: "acoustic folk", mood: "warm", instruments: ["guitar"], style_tags: ["acoustic", "folk"], lyrics: "[verse] hello" };
const audioBlueprint = (o: Record<string, unknown>) => {
  const r = bp.buildBlueprint(bp.blueprintInputSchema.parse({ output: { type: "audio" }, ...o }), [song]);
  assert.equal(r.ok, true, JSON.stringify(r.conflicts));
  return r.blueprint;
};

test("original tags come from the source DNA (deduplicated), never empty", () => {
  assert.equal(originalTagsFor(dna), "acoustic, folk, acoustic folk, warm, guitar");
  assert.equal(originalTagsFor(null), "music");
});

test("a style remix keeps the source lyrics and sends the new style", () => {
  const input = buildAceStepInput(audioBlueprint({ keep: ["melody"], change: { genre: "Orchestral", instruments: "strings, brass" } }), dna);
  assert.equal(input.edit_mode, "remix");
  assert.equal(input.tags, `orchestral, strings, brass, ${QUALITY_TAGS}`);
  assert.equal(input.lyrics, "[verse] hello");
  assert.equal(input.original_lyrics, "[verse] hello");
});

test("changing only the words uses lyrics mode and the new lyrics", () => {
  const input = buildAceStepInput(audioBlueprint({ keep: ["melody"], change: { lyrics: "[chorus] new words" } }), dna);
  assert.equal(input.edit_mode, "lyrics");
  assert.equal(input.lyrics, "[chorus] new words");
  assert.equal(input.tags, `acoustic, folk, acoustic folk, warm, guitar, ${QUALITY_TAGS}`, "style unchanged, quality asked for");
});

test("instrumentals stay instrumental", () => {
  const input = buildAceStepInput(audioBlueprint({ change: { genre: "jazz" } }), { ...dna, lyrics: "" });
  assert.equal(input.lyrics, "[inst]");
});

test("the listening prompt compares source and remix and refuses identification", () => {
  const p = buildListeningCheckPrompt(["melody", "vocals"]);
  assert.match(p, /Audio 1 is the ORIGINAL track; Audio 2 is a GENERATED remix/);
  assert.match(p, /"melody": does Audio 2 keep the same melody as Audio 1\?/);
  assert.match(p, /Never identify who is singing or speaking/);
});

test("audio-to-video prompts label audio and ask for lip-sync", () => {
  const refs = [{ role: "character", position: 0, media: "image", dna: { subject: "singer" } }, { role: "music", position: 1, media: "audio", dna: { kind: "music", genre: "pop", vocals: { present: true } } }];
  assert.equal(referenceLabel(refs, 1, "video"), "@Audio1");
  const r = bp.buildBlueprint(
    bp.blueprintInputSchema.parse({ instruction: "she sings on stage", output: { type: "video" } }),
    [{ id: "i", ...refs[0], media_type: "image", dna_status: "ready" }, { id: "a", ...refs[1], media_type: "audio", dna_status: "ready", duration_seconds: 10 }],
  );
  assert.equal(r.ok, true);
  const prompt = buildRemixPrompt(r.blueprint, refs, null, "video");
  assert.match(prompt, /- @Audio1 \(music\): music; pop/);
  assert.match(prompt, /Use @Audio1 as the soundtrack; time cuts and movement to its rhythm\./);
  assert.match(prompt, /@Audio1 has vocals: sync any visible singing to them\./);
});

test("wiring: audio generator, audio URLs for video, real lengths, listening check", () => {
  assert.match(read("../lib/remix/generation.ts"), /if \(outputType === "audio"\) return falAudioGenerator;/);
  assert.match(read("../lib/remix/falVideoGenerator.ts"), /audioUrls: audios\.map\(\(r\) => r\.url\)/);
  assert.match(read("../lib/remix/worker.ts"), /durationSeconds: r\.duration_seconds,/);
  assert.match(read("../lib/remix/consistency.ts"), /if \(input\.blueprint\.output\.type === "audio"\) return validateAudioOutput/);
});

test("regression: the worker gives the checks each reference's media (found in the live audio test)", () => {
  // Without it the listening check reported "No source track to compare with".
  const worker = read("../lib/remix/worker.ts");
  const checkRefs = worker.slice(worker.indexOf("validateRemixOutput({"));
  assert.match(checkRefs, /media: r\.media_type,/);
});
