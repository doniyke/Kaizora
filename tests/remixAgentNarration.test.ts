// The agent does the work: "make a voiceover" runs narration itself (within the limit), no file or result needed.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const rules = await import(new URL("../lib/remix/studioAgentRules.ts", import.meta.url).href);

test("narration is one of the agent's paid tools, with the words and a stock voice", () => {
  assert.ok(rules.PAID_TOOLS.includes("narration"));
  const decl = JSON.stringify(rules.studioAgentTools());
  assert.match(decl, /"script":\{"type":"STRING"/);
  assert.match(decl, /"voice":\{"type":"STRING".*"enum":\["Aria"/);
  assert.match(read("../lib/remix/agentActions.ts"), /narration: agentNarration,/);
});

test("narration needs no result or file, and refuses an empty script", () => {
  const c = read("../lib/remix/agentChat.ts");
  assert.match(c, /const target = tool === "narration" \? \{\} : ref \? \{ reference_id: ref\.id \} : \{ version_id: this\.needVersion\(\) \};/);
  assert.match(c, /if \(!call\.script\) return \{ ok: false, error: "Narration needs the words to read\." \};/);
});

test("a file the agent adds shows in Files at once", () => {
  assert.match(read("../app/remix/studio/[projectId]/page.tsx"), /void loadVersions\(\);\s*\/\/ A new file the agent made \(a narration\) shows in Files at once\.\s*void loadProject\(\);/);
});
