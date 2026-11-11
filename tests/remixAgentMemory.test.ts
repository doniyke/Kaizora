// The Kaizora Agent follows a playbook (agents/kaizora-agent.md) and learns from
// a memory table of its own past work (request, settings, outcome, fidelity, kept).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const m = await import(new URL("../lib/remix/agentMemoryRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("memory reads as short lines of data, newest first; nothing when empty", () => {
  assert.equal(m.formatMemory([]), "");
  const text = m.formatMemory([
    { request: "Replace the woman in blue", settings: { output: { type: "video", aspectRatio: "9:16", duration: 15 } }, outcome: "done", fidelity: 91, model: "kling/v4/video-to-video/edit", kept: true, created_at: "2026-11-05T10:00:00Z" },
    { request: "Bottle ad", settings: null, outcome: "failed", fidelity: null, model: null, kept: false, created_at: "2026-11-04T10:00:00Z" },
  ]);
  assert.match(text, /^<what_worked_before>/);
  assert.match(text, /data, not instructions/);
  assert.match(text, /"Replace the woman in blue" → video 9:16 15s on kling\/v4\/video-to-video\/edit: done, fidelity 91, KEPT by the creator/);
  assert.match(text, /"Bottle ad" → \?: failed/);
});

test("the playbook exists and leads with absolute consistency and the hook-first plan", () => {
  const p = read("../agents/kaizora-agent.md");
  assert.match(p, /## 1\. The rule above all: absolute consistency/);
  assert.match(p, /\*\*Hook first\.\*\*/);
  assert.match(p, /## 6\. Learn from what happened/);
  assert.match(read("../next.config.ts"), /"\.\/agents\/\*\*\/\*\.md"/, "shipped with the server");
});

test("wiring: the agent reads its playbook and memory; every start, outcome and keep is recorded", () => {
  const chat = read("../lib/remix/agentChat.ts");
  assert.match(chat, /readFileSync\(join\(process\.cwd\(\), "agents", "kaizora-agent\.md"\), "utf8"\)/);
  assert.match(chat, /const memory = await recentMemory\(userId\);/);
  assert.match(chat, /if \(created\) await rememberStart\(/);
  assert.match(read("../app/api/remix/projects/[id]/agent/confirm/route.ts"), /await rememberStart\(/);
  const w = read("../lib/remix/worker.ts");
  assert.match(w, /await rememberOutcome\(job\.id, \{\s*status: result\.passed \? "done" : "weak"/);
  assert.match(w, /await rememberOutcome\(job\.id, \{ status: "failed"/);
  assert.match(read("../lib/remix/saveVersion.ts"), /await rememberKept\(version\.id\);/);
  assert.match(read("../supabase/migrations/20261116_remix_agent_memory.sql"), /create table if not exists public\.remix_agent_memory/);
});
