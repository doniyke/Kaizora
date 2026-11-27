// Charles 2026-11-27: "The agent is no longer able to pull in elements." His Enhanced brief named "Cleo"
// from his library, but an Enhanced prompt is planned without the agent, so add_from_library never ran
// and the video was made from words. Now the brief's named elements come in first.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { enhanceLibraryLine, namedInText } = await import(new URL("../lib/remix/libraryMatchRules.ts", import.meta.url).href);
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

type Item = { id: string; name: string; kind: string };
// Charles's saved library on staging, 2026-11-27.
const LIBRARY: Item[] = [
  ["JAVO", "product"], ["Cleo", "character"], ["Jubae", "character"], ["Samurai Sword", "product"],
  ["Feudal Japan", "environment"], ["Samurai", "clothing"], ["Star World", "environment"], ["Wild West", "style"],
  ["VIVA FORM", "product"], ["VIVA FORM", "clothing"], ["Maya", "character"], ["Summer Outfit", "clothing"],
  ["10 Hand Bag", "product"], ["Young Kaela", "character"], ["Kaela", "character"], ["Max Out Gym", "product"],
].map(([name, kind], i) => ({ id: `s${i}`, name, kind }));
const names = (text: string) => namedInText(text, LIBRARY).map((i: Item) => i.name);

test("his Enhanced brief of 11-27 pulls in Cleo", () => {
  const brief = "FORMAT: 10 seconds, 1:1 square aspect ratio, unboxing ad.\nSOURCES OF TRUTH: Cleo, matching the woman in the reference. The product, matching product 10 with its exact white rectangular box.";
  assert.deepEqual(names(brief), ["Cleo"]);
});

test("whole names only, any case, and a product named the way he saved it", () => {
  assert.deepEqual(names("Cleo holds the 10 hand bag next to the javo can."), ["JAVO", "Cleo", "10 Hand Bag"]);
  assert.deepEqual(names("Cleopatra on a cleome field"), [], "part of a word is not the name");
  assert.deepEqual(names("Maya's run"), ["Maya"], "a possessive still names her");
});

test("the longer name wins where one sits inside another", () => {
  assert.deepEqual(names("Young Kaela at the Max Out Gym"), ["Young Kaela", "Max Out Gym"]);
  assert.deepEqual(names("Young Kaela and Kaela, twenty years apart"), ["Young Kaela", "Kaela"], "both, when both are named");
  assert.deepEqual(names("A Samurai Sword in Feudal Japan"), ["Samurai Sword", "Feudal Japan"], "not the Samurai outfit as well");
});

test("a name two items share is left to the creator", () => {
  assert.deepEqual(names("VIVA FORM leggings"), []);
});

test("Enhance is told the saved names, to keep them word for word", () => {
  const line = enhanceLibraryLine(LIBRARY.slice(0, 3), ["Cleo"]);
  assert.match(line, /"JAVO" \(product\)/);
  assert.doesNotMatch(line, /"Cleo"/, "not the ones already in the project");
  assert.match(line, /never "product 10"/);
  assert.equal(enhanceLibraryLine([], []), null);
});

test("both paths use it: the plan made without the agent, and Enhance", () => {
  const chat = read("../lib/remix/agentChat.ts");
  const branch = chat.slice(chat.indexOf("} else if (direct || asWritten) {"));
  assert.ok(branch.indexOf("tools.pullNamed(lastUser)") > 0 && branch.indexOf("tools.pullNamed(lastUser)") < branch.indexOf('tools.run("plan_remix"'), "named elements come in before the plan");
  assert.match(chat, /const out = await this\.addFromLibrary\(\{ name: item\.name \}\);/);
  const enhance = read("../lib/remix/promptEnhance.ts");
  assert.match(enhance, /buildProjectContext\(project\.title \?\? "Untitled", contextRefs, null, project\.initial_plan \?\? null, libraryLine\)/);
});
