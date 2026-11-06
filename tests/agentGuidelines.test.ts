import test from "node:test";
import assert from "node:assert/strict";

const { GUIDED_AGENTS, loadGuidelines } = await import(new URL("../lib/agents/guidelines.ts", import.meta.url).href);

test("every guided agent has its guidelines file, and it's short enough to send every time", async () => {
  assert.ok(GUIDED_AGENTS.length > 0);
  for (const agent of GUIDED_AGENTS) {
    const guidelines = await loadGuidelines(agent);
    assert.ok(guidelines.length > 200, `${agent} guidelines look empty`);
    assert.ok(guidelines.length < 6000, `${agent} guidelines are ${guidelines.length} characters`);
  }
});

test("an agent without its file fails instead of running on nothing", async () => {
  await assert.rejects(loadGuidelines("campaigns/nobody"), /ENOENT/);
});

test("the brief guidelines cover learning from earlier drafts", async () => {
  assert.match(await loadGuidelines("campaigns/brief"), /Learning from earlier drafts/);
});
