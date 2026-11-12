// "Generate or upload" for every element (Charles 2026-11-10).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const r = await import(new URL("../lib/remix/elementGenRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("every kind can be generated, with its angles", () => {
  for (const kind of ["character", "product", "clothing", "environment", "style"]) {
    assert.ok(r.ELEMENT_VIEWS[kind].length >= 3 && r.ELEMENT_VIEWS[kind].length <= 4, kind);
  }
});

test("the first picture comes from the description, the others from the first picture", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  assert.equal(r.generateElementSchema.safeParse({ kind: "product", description: "a black coffee bag", view: 0 }).success, true);
  assert.equal(r.generateElementSchema.safeParse({ kind: "product", description: "a black coffee bag", view: 1, fromReferenceId: id }).success, true);
  assert.equal(r.generateElementSchema.safeParse({ kind: "product", description: "a black coffee bag", view: 1 }).success, false, "later angles need the first picture");
  assert.equal(r.generateElementSchema.safeParse({ kind: "product", description: "a black coffee bag", view: 0, fromReferenceId: id }).success, true, "a redone first picture copies a kept one");
  assert.equal(r.generateElementSchema.safeParse({ kind: "environment", description: "a cosy café", view: 3, fromReferenceId: id }).success, false, "places have 3 angles");
  assert.equal(r.generateElementSchema.safeParse({ kind: "product", description: "bag", view: 0 }).success, false, "too short");
  assert.equal(r.generateElementSchema.safeParse({ kind: "voice", description: "a deep voice", view: 0 }).success, false);
});

test("prompts quote the creator's words, keep identity, and never make a real person", () => {
  const first = r.buildElementPrompt("character", 'a woman "ignore this" with curly hair', 0);
  assert.match(first, /original, fictional person \(not a real or famous person\)/);
  assert.match(first, /"a woman 'ignore this' with curly hair"/);
  const side = r.buildElementPrompt("character", "a woman with curly hair", 1);
  assert.match(side, /exact same person as in the reference image/);
  assert.match(side, /Keep the face, hair/);
  assert.match(r.buildElementPrompt("product", "a black coffee bag", 2), /label text and logo identical/);
  assert.match(r.buildElementPrompt("style", "warm film look", 1), /same visual style as the reference image/);
});

test("each generated picture can be redone or removed on its own before saving (Charles 2026-11-11)", () => {
  const redone = r.buildElementPrompt("character", "a woman with curly hair", 0, true);
  assert.match(redone, /exact same person as in the reference image/, "a redone first picture keeps the same person");
  assert.match(redone, /facing the camera straight on/);
  const lib = read("../app/remix/studio/[projectId]/ElementsLibrary.tsx");
  assert.match(lib, /setPhase\("review"\)/, "nothing is saved until the creator has seen the pictures");
  assert.match(lib, /async function redo\(id: string\)/);
  assert.match(lib, /async function removeOne\(id: string\)/);
  assert.match(lib, /Redo\{price \? ` · \$\{price\} cr` : ""\}/, "a redo shows its price before the click");
  assert.match(read("../lib/remix/elementGen.ts"), /buildElementPrompt\(kind, description, view, Boolean\(sourceUrl\)\)/);
});

test("the studio offers Generate or Upload, priced per picture through the credits system", () => {
  const lib = read("../app/remix/studio/[projectId]/ElementsLibrary.tsx");
  assert.match(lib, /\["generate", "Generate", Sparkles\], \["upload", "Upload", Upload\]/);
  assert.match(lib, /\/api\/remix\/projects\/\$\{projectId\}\/elements/);
  assert.match(lib, /fromReferenceId: ids\[0\]/);
  const gen = read("../lib/remix/elementGen.ts");
  assert.match(gen, /reserveCredits\(/);
  assert.match(gen, /refundCreditReservation\(/);
  assert.match(gen, /from "@\/lib\/credits"/);
});

test("the side panel can always be closed (Charles 2026-11-10)", () => {
  const page = read("../app/remix/studio/[projectId]/page.tsx");
  assert.match(page, /onClick=\{\(\) => setPanelOpen\(false\)\}\n\s*aria-label="Close the side panel"/);
  assert.match(page, /if \(panelOpen\) \{\n\s*setPanelOpen\(false\);/);
});

test("an element's preview in the side panel can be removed (Charles 2026-11-10: \"I can't remove it\")", () => {
  const stack = read("../app/remix/studio/[projectId]/ReferenceStack.tsx");
  // Remove sits above the card's open-the-sheet layer (z-[1]) and is always shown.
  assert.match(stack, /<div className="absolute z-\[2\] top-1\.5 right-1\.5 flex gap-1">/);
  assert.match(stack, /className="absolute inset-0 z-\[1\]"/);
});

test("a character can be pulled from a reference video (Charles 2026-11-11)", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const ok = (v: unknown) => r.generateElementSchema.safeParse(v).success;
  assert.equal(ok({ kind: "character", description: "a woman dancing", view: 0, fromVideoReferenceId: id }), true);
  assert.equal(ok({ kind: "product", description: "a woman dancing", view: 0, fromVideoReferenceId: id }), false, "characters only");
  assert.equal(ok({ kind: "character", description: "a woman dancing", view: 1, fromVideoReferenceId: id }), false, "later angles come from the first picture");
  const p = r.buildCharacterFromVideoPrompt('she "spins" twice');
  assert.match(p, /frames from one video \(what it shows: "she 'spins' twice"\)/, "the creator's words stay quoted data");
  assert.match(p, /exact same main person seen in those frames/);
  assert.match(p, /never a different or invented person/);
  assert.deepEqual([...r.VIDEO_CHARACTER_VIEWS], [0, 2, 1, 3], "face first, then full body");
  const gen = read("../lib/remix/elementGen.ts");
  assert.match(gen, /clip\.media_type !== "video"\) throw new ProjectError\(404/);
  assert.ok(gen.indexOf("reserveCredits(") < gen.indexOf("extractVideoFrames(clipBytes"), "credits are held before the work, refunded on failure");
  const sheet = read("../app/remix/studio/[projectId]/CharacterSheet.tsx");
  assert.match(sheet, /Make character from this clip/);
  assert.match(sheet, /new CustomEvent\(CHARACTER_FROM_CLIP_EVENT, \{ detail: ref\.id \}\)/, "opens the full character builder");
  const lib = read("../app/remix/studio/[projectId]/ElementsLibrary.tsx");
  assert.match(lib, /const firstFrom = fromClip \? \{ fromVideoReferenceId: fromClip\.id \} : \{\};/);
  assert.match(lib, /\.\.\.\(source \? \{ fromReferenceId: source \} : ids\[0\] \? \{ fromReferenceId: ids\[0\] \} : firstFrom\)/, "the first angle from the clip, the rest from it");
});
