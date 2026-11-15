// Charles 2026-11-15: "The text box for adding a new product doesn't allow for a complete prompt."
// The element and new-character boxes cut at 500 characters without a word; now they take 4,000,
// say when the text is too long, and never cut it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const eg = await import(new URL("../lib/remix/elementGenRules.ts", import.meta.url).href);
const nc = await import(new URL("../lib/remix/newCharacterRules.ts", import.meta.url).href);
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("a full product prompt is accepted, up to 4,000 characters", () => {
  assert.equal(eg.ELEMENT_DESCRIPTION_MAX, 4000);
  const long = "A matte black stainless steel water bottle with a bamboo lid. ".repeat(60).slice(0, 3500);
  assert.equal(eg.generateElementSchema.safeParse({ kind: "product", description: long, view: 0 }).success, true);
  assert.equal(eg.generateElementSchema.safeParse({ kind: "product", description: "x".repeat(4000), view: 0 }).success, true);
  assert.equal(eg.generateElementSchema.safeParse({ kind: "product", description: "x".repeat(4001), view: 0 }).success, false);
  assert.equal(nc.newCharacterSchema.safeParse({ description: long }).success, true, "New character takes the same length");
  assert.equal(nc.newCharacterSchema.safeParse({ description: "x".repeat(4001) }).success, false);
});

test("the whole description reaches the image prompt", () => {
  const long = `${"detail ".repeat(400)}END`;
  assert.ok(eg.buildElementPrompt("product", long, 0).includes("END"));
  assert.ok(nc.buildCharacterPrompt(long).includes("END"));
});

test("neither box cuts the text: both show how long it is and stop Generate when too long", () => {
  const library = read("app/remix/studio/[projectId]/ElementsLibrary.tsx");
  const agent = read("app/remix/studio/[projectId]/AgentPrompt.tsx");
  for (const [name, source] of [["Elements library", library], ["New character", agent]] as const) {
    assert.doesNotMatch(source, /\.slice\(0, 500\)/, `${name}: no silent cut`);
    assert.match(source, /<LengthNote length=\{[a-zA-Z]+\.trim\(\)\.length\} max=\{ELEMENT_DESCRIPTION_MAX\} \/>/, `${name}: length shown`);
    assert.match(source, /resize-y min-h-20 max-h-\[50vh\]/, `${name}: the box can be made bigger`);
  }
  assert.match(library, /onChange=\{\(e\) => setDescription\(e\.target\.value\)\}/);
  assert.match(library, /&& !tooLong &&/, "Generate waits for a description that fits");
  assert.match(agent, /onChange=\{\(e\) => setNewCharacter\(e\.target\.value\)\}/);
  assert.match(agent, /newCharacter\.trim\(\)\.length > ELEMENT_DESCRIPTION_MAX\}/, "Create character waits too");
  const note = read("app/remix/studio/[projectId]/LengthNote.tsx");
  assert.match(note, /characters too long: shorten it to/);
  assert.match(note, /role="alert"/);
});
