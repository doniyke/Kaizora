// The agent, showcased (Charles 2026-11-09: "an agent powered studio"): what it
// does, and a track record built only from the creator's own real numbers.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const st = await import(new URL("../lib/remix/agentStatsRules.ts", import.meta.url).href);
const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), "utf8");

const job = (status: string, retries: number, mins: number | null) => ({
  status,
  auto_retries_used: retries,
  created_at: "2026-11-09T10:00:00Z",
  finished_at: mins === null ? null : new Date(Date.parse("2026-11-09T10:00:00Z") + mins * 60000).toISOString(),
});

test("the track record is computed from real versions and jobs only", () => {
  const versions = [
    { validation: { face: { score: 90, verdict: "pass" }, product: { score: 80, verdict: "pass" } } },
    { validation: { face: { score: 70, verdict: "weak" } } },
    { validation: null },
  ];
  const s = st.computeAgentStats(versions, [job("done", 1, 2), job("done", 2, 4), job("done", 0, 9), job("failed", 3, 1), job("running", 0, null)]);
  assert.equal(s.made, 3);
  assert.equal(s.averageMatch, 78, "(85 + 70) / 2, unchecked versions left out");
  assert.equal(s.autoFixes, 3, "only finished jobs count");
  assert.equal(s.medianMinutes, 4);
});

test("nothing is shown as a number when there is no data", () => {
  const s = st.computeAgentStats([], []);
  assert.deepEqual(s, { made: 0, averageMatch: null, autoFixes: 0, medianMinutes: null });
});

test("the agent is on the start screen; its stats are the creator's own", () => {
  const prompt = read("../app/remix/studio/[projectId]/AgentPrompt.tsx");
  assert.match(prompt, /<AgentBadge \/>/);
  // The landing page shows the same start screen to visitors (2026-11-21): the record is read only with an account.
  assert.match(prompt, /<AgentPipeline active=\{!hasResult && member\} \/>/);
  const ui = read("../app/remix/studio/[projectId]/AgentShowcase.tsx");
  assert.match(ui, /stats && stats\.made > 0/, "the record only shows with real work behind it");
  assert.match(read("../lib/remix/agentStats.ts"), /\.eq\("owner_id", userId\)/);
  assert.match(read("../app/api/remix/agent-stats/route.ts"), /requireRemixUser/);
});
