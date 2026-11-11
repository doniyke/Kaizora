import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dnaSchema = await import(new URL("../lib/remix/dnaSchema.ts", import.meta.url).href);
const { buildRemixPrompt } = await import(new URL("../lib/remix/promptBuilder.ts", import.meta.url).href);
const bp = await import(new URL("../lib/remix/blueprintRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

const sample = {
  subject: "woman dancing on a rooftop",
  characters: ["woman in a red dress"],
  shots: ["wide shot, woman spins", "close-up, smiling face"],
  camera_movement: "slow push-in",
  pacing: "fast cuts on the beat",
  motion_intensity: "high",
  text_and_logos: ["SUMMER"],
  audio: { present: true, dialogue: "", music: "upbeat pop", sound_effects: ["crowd cheer"] },
};

test("video DNA parses, fills defaults and drops unknown keys", () => {
  const r = dnaSchema.parseVideoDna(JSON.stringify({ ...sample, celebrity_name: "x" }));
  assert.equal(r.ok, true);
  assert.equal(r.dna.subject, "woman dancing on a rooftop");
  assert.deepEqual(r.dna.shots.length, 2);
  assert.equal(r.dna.lighting, "");
  assert.deepEqual(r.dna.objects, []);
  assert.equal("celebrity_name" in r.dna, false);
});

test("video DNA accepts fenced JSON and refuses bad JSON or bad values", () => {
  assert.equal(dnaSchema.parseVideoDna("```json\n" + JSON.stringify(sample) + "\n```").ok, true);
  assert.equal(dnaSchema.parseVideoDna("not json").ok, false);
  assert.equal(dnaSchema.parseVideoDna({ ...sample, motion_intensity: "extreme" }).ok, false);
});

test("prompts: whole-clip prompt covers sound; frames prompt says sound was not analysed", () => {
  assert.match(dnaSchema.VIDEO_DNA_PROMPT, /see and hear/);
  assert.match(dnaSchema.VIDEO_DNA_PROMPT, /NEVER identify/);
  const frames = dnaSchema.videoFramesDnaPrompt(8, 12.4);
  assert.match(frames, /8 still frames/);
  assert.match(frames, /12 seconds long/);
  assert.match(frames, /cannot hear/);
  assert.match(frames, /"present": false/);
  assert.match(frames, /NOT one entry per frame/, "frames are not shots");
  assert.doesNotMatch(dnaSchema.videoFramesDnaPrompt(8, null), /seconds long/);
});

test("dna.ts analyses video: inline when small, frames when large, and blanks sound from frames", () => {
  const src = read("../lib/remix/dna.ts");
  assert.match(src, /ref\.media_type !== "video"/);
  assert.match(src, /MAX_INLINE_VIDEO_BYTES = 19 \* 1024 \* 1024/);
  assert.match(src, /size <= MAX_INLINE_VIDEO_BYTES \? "video" : "frames"/);
  assert.match(src, /basis === "frames" \? \{ present: false/);
  assert.match(src, /analysis_basis: basis/);
  assert.match(src, /expectMedia\(bytes, "video"\)/, "a renamed file is refused");
});

test("creator DNA edits on a video reference are validated with the video schema", () => {
  const src = read("../lib/remix/projects.ts");
  assert.match(src, /current\?\.media_type === "video"\s*\?\s*parseVideoDna\(input\.dna\)/);
});

test("analysis is managed on the server: the studio shows no analysis buttons or editors", () => {
  const ui = read("../app/remix/studio/[projectId]/ReferenceStack.tsx");
  assert.doesNotMatch(ui, /DnaEditor|Re-analyse|\/analyze/);
});

test("analysed video DNA describes the video reference in the prompt", () => {
  const dance = { role: "motion", position: 0, media: "video", dna: { subject: "woman dancing", camera_movement: "slow push-in", pacing: "fast" } };
  const built = bp.buildBlueprint(
    bp.blueprintInputSchema.parse({ change: { location: "beach" }, output: { type: "video" } }),
    [{ id: "c", ...dance, media_type: "video", dna_status: "ready", duration_seconds: 6 }],
  );
  assert.equal(built.ok, true);
  const p = buildRemixPrompt(built.blueprint, [dance], null, "video");
  assert.match(p, /- @Video1 \(motion\): woman dancing; camera: slow push-in; pacing: fast/);
  const plain = buildRemixPrompt(built.blueprint, [{ ...dance, dna: null }], null, "video");
  assert.match(plain, /- @Video1 \(motion\): see video/);
});

test("Charles 2026-11-10: a motion clip opens a motion sheet, not a character sheet, and the prompt reads it", async () => {
  const D = "../app/remix/studio/[projectId]/";
  const sheet = read(`${D}CharacterSheet.tsx`);
  assert.match(sheet, /motion: "Motion sheet"/);
  assert.match(sheet, /\{sheetTitle\(role\)\}/, "the title follows the kind of element");
  for (const f of ["How the subject moves", "Camera movement", "Pacing", "Energy", "Your direction"]) assert.ok(sheet.includes(f), f);
  assert.match(sheet, /camera_movement: camera\.trim\(\)/);
  assert.match(sheet, /subject_movement: movement\.trim\(\)/);
  assert.match(read(`${D}ReferenceStack.tsx`), /Open the \$\{sheetTitle\(ref\.role\)\.toLowerCase\(\)\} of/);

  const dna = await import(new URL("../lib/remix/dnaSchema.ts", import.meta.url).href);
  const parsed = dna.parseVideoDna({ subject: "woman dancing", notes: "copy only the camera move", motion_intensity: "high" });
  assert.equal(parsed.ok && parsed.dna.notes, "copy only the camera move", "the creator's direction is kept");

  const dance = { role: "motion", position: 0, media: "video", dna: { subject: "woman dancing", subject_movement: "spins twice", camera_movement: "slow push-in", pacing: "fast", motion_intensity: "high", notes: 'copy only the "camera" move' } };
  const built = bp.buildBlueprint(
    bp.blueprintInputSchema.parse({ change: { location: "beach" }, output: { type: "video" } }),
    [{ id: "c", ...dance, media_type: "video", dna_status: "ready", duration_seconds: 6 }],
  );
  assert.equal(built.ok, true);
  const p = buildRemixPrompt(built.blueprint, [dance], null, "video");
  assert.match(p, /- @Video1 \(motion\): woman dancing; movement: spins twice; camera: slow push-in; pacing: fast; energy: high; creator's note: copy only the 'camera' move/);
});
