// v1.0 §24 Reference Intelligence: image shadows and spatial relationships;
// audio rhythm, dynamics, melody, harmony and sound effects. Older analyses
// (without these fields) still parse; tempo and key are never asked of the model.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dna = await import(new URL("../lib/remix/dnaSchema.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("image analysis: shadows and spatial relationships are asked for and kept", () => {
  assert.match(dna.IMAGE_DNA_PROMPT, /"shadows": string/);
  assert.match(dna.IMAGE_DNA_PROMPT, /"spatial_relationships": string/);
  const r = dna.parseImageDna({ subject: "bottle", shadows: "soft, falling left", spatial_relationships: "bottle centred, hand behind it" });
  assert.equal(r.ok, true);
  assert.equal(r.dna.shadows, "soft, falling left");
  assert.equal(r.dna.spatial_relationships, "bottle centred, hand behind it");
  const old = dna.parseImageDna({ subject: "bottle" });
  assert.equal(old.ok, true, "older analyses still parse");
  assert.equal(old.dna.shadows, "");
});

test("audio analysis: rhythm, dynamics, melody, harmony, sound effects; still no tempo or key", () => {
  for (const key of ["rhythm", "dynamics", "melody", "harmony"]) assert.match(dna.AUDIO_DNA_PROMPT, new RegExp(`"${key}": string`), key);
  assert.match(dna.AUDIO_DNA_PROMPT, /"sound_effects": string\[\]/);
  assert.match(dna.AUDIO_DNA_PROMPT, /Do NOT state tempo\/BPM or musical key, not even inside melody or harmony/);
  const r = dna.parseAudioDna({ kind: "music", rhythm: "swung", dynamics: "quiet verse, loud chorus", melody: "rising hook", harmony: "warm loop", sound_effects: ["rain"] });
  assert.equal(r.ok, true);
  assert.deepEqual([r.dna.rhythm, r.dna.dynamics, r.dna.melody, r.dna.harmony, r.dna.sound_effects], ["swung", "quiet verse, loud chorus", "rising hook", "warm loop", ["rain"]]);
  assert.deepEqual(dna.parseAudioDna({ kind: "speech" }).dna.sound_effects, [], "older analyses still parse");
  assert.equal(dna.parseAudioDna({ sound_effects: Array(11).fill("x") }).dna.sound_effects.length, 10, "bounded: extra items are dropped");
});

test("analysis fields stay correctable through the API; the studio manages them automatically", () => {
  const ui = read("../app/remix/studio/[projectId]/ReferenceStack.tsx");
  assert.doesNotMatch(ui, /DNA_TEXT_FIELDS|AUDIO_TEXT_FIELDS/, "no field editors in the studio");
  assert.match(read("../lib/remix/projects.ts"), /parseVideoDna\(input\.dna\)/, "the update route still validates corrections");
});
