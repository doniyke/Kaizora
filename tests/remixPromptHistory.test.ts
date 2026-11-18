// Charles 2026-11-14: "the prompt boxes are limited and large complex prompts don't fit"; "some
// type of prompt history where the prompts get a short label and we can revisit them".
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const chat = await import(new URL("../lib/remix/agentChatRules.ts", import.meta.url).href);
const hist = await import(new URL("../lib/remix/promptHistoryRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("a long prompt fits the agent's box, and its plan keeps up to 6,000 characters of it (Charles 2026-11-16)", () => {
  assert.equal(chat.MAX_MESSAGE_CHARS, 8000);
  assert.equal(chat.PLAN_INSTRUCTION_MAX, 6000);
  assert.ok(chat.MAX_HISTORY_CHARS >= chat.MAX_MESSAGE_CHARS * 2, "a long message and its context both fit");
  const long = "x".repeat(7500);
  assert.ok(chat.agentChatSchema.safeParse({ messages: [{ role: "user", content: long }] }).success);
  const rules = read("../lib/remix/studioAgentRules.ts");
  assert.match(rules, /Only if it is longer than 6,000 characters, condense it to fit: keep every section and its heading/);
  assert.match(rules, /Never cut it off at the end\./);
  // Every prompt box holds 6,000 (Charles 2026-11-17: "Adjust prompt boxes to 6,000").
  assert.match(read("../app/remix/studio/[projectId]/IntentPanel.tsx"), /maxLength=\{INSTRUCTION_MAX\}/);
});

test("prompt history: what is kept, its short name, and what counts as the same prompt", () => {
  assert.equal(hist.cleanPrompt("  hi "), null, "too short to be a prompt");
  assert.equal(hist.cleanPrompt(42), null);
  assert.equal(hist.cleanPrompt("Fix this following the Decision Layer plan."), null, "the studio's own message isn't the creator's");
  assert.equal(hist.cleanPrompt("y".repeat(9000))!.length, 8000);
  assert.equal(hist.promptKey("Make  A Video\nOf her"), "make a video of her");
  assert.equal(hist.promptLabel("FORMAT: 10s vertical 9:16 character swap. SOURCES OF TRUTH: ..."), "10s vertical 9:16 character swap");
  assert.equal(hist.promptLabel("A cosy kitchen scene where she unboxes the lip gloss and smiles at the camera while the light changes"), "A cosy kitchen scene where she unboxes the lip…");
  assert.equal(hist.cleanLabel("   "), null);
  assert.equal(hist.cleanLabel("  Pink   swap "), "Pink swap");
  assert.equal(hist.cleanLabel("z".repeat(200))!.length, 80);
});

test("prompt history: recorded from the agent box and Manual settings, listed in the prompt bar", () => {
  assert.match(read("../lib/remix/agentChat.ts"), /void recordPrompt\(userId, projectId, parsed\.data\.messages\.at\(-1\)\?\.content, "agent"\);/);
  assert.match(read("../app/api/remix/projects/[id]/jobs/route.ts"), /await recordPrompt\(auth\.userId, id, .*"manual"\);/);
  assert.match(read("../app/remix/studio/[projectId]/AgentPrompt.tsx"), /<PromptHistoryButton/);
  const service = read("../lib/remix/promptHistory.ts");
  assert.match(service, /if \(error\) return \{ available: false, prompts: \[\] \};/, "before the migration: an empty list, not an error");
  assert.match(read("../supabase/rollbacks/20261119_remix_prompt_history_rollback.sql"), /drop table if exists public\.remix_prompt_history;/);
});

test("in a project with a result, the History panel survives the prompt bar folding", () => {
  const bar = read("../app/remix/studio/[projectId]/AgentPrompt.tsx");
  assert.match(bar, /<PromptHistoryButton\n\s+projectId=\{projectId\}\n\s+hidden=\{!open\}/, "always mounted; only its button hides");
  assert.doesNotMatch(bar, /\{open && \(\n\s+<PromptHistoryButton/);
  assert.match(bar, /setBeforeEnhance\(null\);\n\s+setActive\(true\);/, "picking a prompt opens the bar with it");
  assert.match(read("../app/remix/studio/[projectId]/PromptHistory.tsx"), /hidden=\{hidden\}/);
});
