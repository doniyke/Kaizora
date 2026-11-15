// Charles 2026-11-15: "In this voice mode I say use Maya as the character use Vavo as the product in
// a 15 second UGC add. The agent should handle that no problem." The agent now reads every element's
// name (a product's was cut off with its analysis), sees the creator's library, adds a saved element
// by name, and matches a name speech typing misheard.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const lib = await import(new URL("../lib/remix/libraryMatchRules.ts", import.meta.url).href);
const { buildProjectContext } = await import(new URL("../lib/remix/agentChatRules.ts", import.meta.url).href);
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const items = [
  { id: "1", name: "Maya", kind: "character" },
  { id: "2", name: "Vavo", kind: "product" },
  { id: "3", name: "Summit coffee bag", kind: "product" },
  { id: "4", name: "Mara", kind: "character" },
];

test("a long product analysis no longer hides its name from the agent", () => {
  const analysis = {
    environment: "plain light grey studio background with a soft gradient", lighting: "soft even studio lighting from the front left with a gentle fill",
    composition: "product centered, filling two thirds of the frame, front view", spatial_relationships: "visor sits above the chin guard; side panels wrap the temples",
    materials: ["carbon fiber", "brushed aluminum", "smoked polycarbonate visor"], text_and_logos: ["JAVO wordmark on the left side panel"],
    camera: { angle: "eye level", lens: "85mm", depth_of_field: "deep, everything sharp" }, style: "premium product photography", best_use: "product",
  };
  const product = { position: 1, role: "product", media_type: "image", dna_status: "ready", attached: true, dna: { ...analysis, name: "Vavo", edited_by_creator: true } };
  assert.ok(JSON.stringify(product.dna).length > 600, "longer than the 600 characters the agent reads");
  const ctx = buildProjectContext("UGC", [product], null);
  assert.match(ctx, /#2 image, role "product", named "Vavo" \[attached as image 2\]/);
});

test("the agent sees what is in the library and not yet in the project", () => {
  const line = lib.libraryContextLine(items, ["maya"]);
  assert.match(line, /^Creator's saved library, not in this project yet \(add one with add_from_library before planning with it\): /);
  assert.match(line, /"Vavo" \(product\)/);
  assert.doesNotMatch(line, /"Maya"/, "already in the project");
  assert.equal(lib.libraryContextLine(items.slice(0, 1), ["Maya"]), null);
  assert.match(buildProjectContext("UGC", [], null, null, line), /\n\nCreator's saved library/);
});

test("names said aloud find the right library item, and an unclear one finds none", () => {
  const name = (said: string) => lib.closestLibraryItem(said, items)?.name ?? null;
  assert.equal(name("Vavo"), "Vavo");
  assert.equal(name("vavo "), "Vavo");
  assert.equal(name("the Vavo"), "Vavo");
  assert.equal(name("Javo"), "Vavo", "one letter off: misheard");
  assert.equal(name("Summit"), "Summit coffee bag", "the start of a longer name");
  assert.equal(name("Summit cofee bag"), "Summit coffee bag");
  assert.equal(name("Mava"), null, "as close to Maya as to Mara: not a guess");
  assert.equal(name("Bravo"), null, "two letters off a short name is too far; the agent picks from the list itself");
  assert.equal(name(""), null);
  assert.equal(lib.elementName({ name: "  Maya " }), "Maya");
  assert.equal(lib.elementName({ subject: "x" }), null);
});

test("the agent has add_from_library and is told to use names, misheard ones included", () => {
  const rules = read("lib/remix/studioAgentRules.ts");
  assert.match(rules, /name: "add_from_library",/);
  assert.match(rules, /speech typing, which mishears names: match a name to the closest element or library name/);
  assert.match(rules, /only in the creator's saved library: call add_from_library first, then plan with it/);
  const chat = read("lib/remix/agentChat.ts");
  assert.match(chat, /case "add_from_library":\s+return await this\.addFromLibrary\(args\);/);
  assert.match(chat, /const match = closestLibraryItem\(said, items\);/);
  assert.match(chat, /await addSubjectToProject\(this\.userId, this\.projectId, match\.id\);/);
  assert.match(chat, /this\.refs = \(await loadProject\(this\.userId, this\.projectId\)\)\.references;/, "the plan sees what was added");
  assert.match(chat, /buildProjectContext\(project\.title \?\? "Untitled", contextRefs, contextVersion, project\.initial_plan \?\? null, libraryLine\)/);
});

test("names stay on the pictures: from the library, and through a late analysis", () => {
  const saved = read("lib/remix/savedSubjects.ts");
  assert.match(saved, /name: \(f\.dna as \{ name\?: string \}\)\.name \|\| subject\.name/);
  assert.match(saved, /export async function listSubjectNames\(userId: string\)/);
  const dna = read("lib/remix/dna.ts");
  assert.match(dna, /const merged = typeof name === "string" && name\.trim\(\) && dna && typeof dna === "object" \? \{ \.\.\.\(dna as Record<string, unknown>\), name \} : dna;/);
  assert.match(dna, /update\(\{ dna: merged, dna_status: "ready"/);
});
