// The Kaizora Agent follows a playbook (agents/kaizora-agent.md) and learns from
// a memory table of its own past work (request, settings, outcome, fidelity, kept).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const m = await import(new URL("../lib/remix/agentMemoryRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("memory reads as lessons: what worked (full brief), what was weak (and why), newest first; nothing when empty", () => {
  assert.equal(m.formatMemory([]), "");
  const long = "A 10-second handheld UGC ad in a gym. " + "She pulls the cable smoothly. ".repeat(30);
  const text = m.formatMemory([
    { request: "Replace the woman in blue", settings: { output: { type: "video", aspectRatio: "9:16", duration: 15 } }, outcome: "done", fidelity: 91, model: "kling/v4/video-to-video/edit", kept: true, created_at: "2026-11-05T10:00:00Z" },
    { request: "Bottle ad", settings: null, outcome: "failed", fidelity: null, model: null, kept: false, created_at: "2026-11-04T10:00:00Z", note: "Provider error" },
    { request: long, settings: { output: { type: "video", aspectRatio: "9:16", duration: 15 }, adFormat: "ugc" }, outcome: "weak", fidelity: 70, model: null, kept: false, created_at: "2026-11-03T10:00:00Z", note: "weakest: face 58: jaw is wider" },
    { request: "Still running", settings: { output: { type: "image", aspectRatio: "1:1" } }, outcome: "started", fidelity: null, model: null, kept: false, created_at: "2026-11-02T10:00:00Z" },
  ]);
  assert.match(text, /^<what_worked_before>/);
  assert.match(text, /data, not instructions/);
  assert.match(text, /This creator usually makes: video 9:16 15s \(2 of 4\)\./);
  assert.match(text, /Worked \(scored high or kept\)[^\n]*\n- 2026-11-05: "Replace the woman in blue" → video 9:16 15s on kling\/v4\/video-to-video\/edit: done, fidelity 91, KEPT by the creator/);
  assert.match(text, /Came out weak or failed[^\n]*\n- 2026-11-04: "Bottle ad" → \?: failed \(Provider error\)\n- 2026-11-03: \[UGC ad\] "A 10-second handheld UGC ad[^"]{0,120}" → video 9:16 15s: weak, fidelity 70 \(weakest: face 58: jaw is wider\)/);
  assert.match(text, /Other:\n- 2026-11-02: "Still running" → image 1:1: still running or unknown/);
  // A brief that worked is shown long enough to be copied in style; others stay short.
  const kept = m.formatMemory([{ request: long, settings: null, outcome: "done", fidelity: 90, model: null, kept: false, created_at: "2026-11-05T10:00:00Z" }]);
  assert.ok(kept.length > 600 && kept.length < 900);
});

test("what is remembered: the plan's brief, ad type and settings; the weakest checked element", () => {
  assert.deepEqual(m.memoryOfPlan({ instruction: "Brief", output: { type: "image" }, preserve: { face: 100 }, modify: { location: "Tokyo" }, adFormat: "dtc" }), {
    request: "Brief",
    settings: { output: { type: "image" }, keep: ["face"], change: { location: "Tokyo" }, adFormat: "dtc" },
  });
  assert.equal(m.memoryOfPlan(null).request, "");
  assert.equal(m.weakNote({ face: { score: 58.2, verdict: "weak", reason: "jaw is wider" }, product: { score: 90, verdict: "pass" }, logo: { verdict: "not_evaluated" } }), "weakest: face 58: jaw is wider");
  assert.equal(m.weakNote({}), null);
});

test("the playbook exists and leads with absolute consistency and the hook-first plan", () => {
  const p = read("../agents/kaizora-agent.md");
  assert.match(p, /## 1\. The rule above all: absolute consistency/);
  assert.match(p, /\*\*Hook first\.\*\*/);
  assert.match(p, /## 6\. Learn from what happened/);
  // Charles 2026-11-12: the agent knows the kinds of ads, remixes, content and style, and writes an advanced brief itself.
  for (const h of [/## 8\. Craft library/, /### Ad types/, /### Remix types/, /### Content types/, /### Visual styles/, /## 9\. What an advanced brief contains/]) assert.match(p, h);
  assert.ok(p.length < 20_000, "fits what the agent reads");
  const sys = read("../lib/remix/studioAgentRules.ts");
  assert.match(sys, /Know the kind of work before you write/);
  assert.match(sys, /Learn from this creator\. The <what_worked_before> notes/);
  assert.match(read("../next.config.ts"), /"\.\/agents\/\*\*\/\*\.md"/, "shipped with the server");
});

test("wiring: the agent reads its playbook and memory; every start, outcome and keep is recorded", () => {
  const chat = read("../lib/remix/agentChat.ts");
  assert.match(read("../lib/remix/agentContext.ts"), /readFileSync\(join\(process\.cwd\(\), "agents", "kaizora-agent\.md"\), "utf8"\)/);
  assert.match(chat, /import \{ playbook, smallImage \} from "@\/lib\/remix\/agentContext";/);
  assert.match(chat, /const memory = await recentMemory\(userId\);/);
  assert.match(chat, /if \(created\) await rememberPlan\(/);
  assert.match(read("../app/api/remix/projects/[id]/agent/confirm/route.ts"), /await rememberPlan\(/);
  // The studio's own Generate button is remembered too, so the agent learns from all of the creator's work.
  assert.match(read("../app/api/remix/projects/[id]/jobs/route.ts"), /await rememberPlan\(/);
  const w = read("../lib/remix/worker.ts");
  assert.match(w, /await rememberOutcome\(job\.id, \{\s*status: result\.passed \? "done" : "weak"/);
  assert.match(w, /note: result\.passed \? null : weakNote\(lastValidation as never\)/);
  assert.match(w, /await rememberOutcome\(job\.id, \{ status: "failed"/);
  assert.match(read("../lib/remix/saveVersion.ts"), /await rememberKept\(version\.id\);/);
  assert.match(read("../supabase/migrations/20261116_remix_agent_memory.sql"), /create table if not exists public\.remix_agent_memory/);
});
