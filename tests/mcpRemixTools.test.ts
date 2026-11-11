import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const rl = await import(new URL("../lib/agency/mcpRateLimit.ts", import.meta.url).href);
const keys = await import(new URL("../lib/agency/apiKeys.ts", import.meta.url).href);
const src = readFileSync(new URL("../lib/agency/mcpServer.ts", import.meta.url), "utf8");

// ── Rate limiter ──

test("rate limiter allows up to the limit per key per window, then gives a retry time", () => {
  const limiter = rl.createRateLimiter(3, 60_000);
  const t0 = 1_000_000;
  for (let i = 0; i < 3; i++) assert.deepEqual(limiter.take("key-a", t0 + i), { ok: true });
  const refused = limiter.take("key-a", t0 + 10);
  assert.equal(refused.ok, false);
  assert.equal(refused.retryAfterSeconds, 60);
  assert.deepEqual(limiter.take("key-b", t0 + 10), { ok: true }, "keys are counted separately");
  assert.deepEqual(limiter.take("key-a", t0 + 60_001), { ok: true }, "the window slides");
});

test("contract limits per key per minute", () => {
  assert.deepEqual({ ...rl.MCP_LIMITS }, { read: 120, action: 20, confirm: 10 });
});

// ── Scope ──

test("remix:read is a new scope, not on by default (least privilege)", () => {
  assert.ok(keys.isApiKeyScope("remix:read"));
  assert.match(keys.API_KEY_SCOPES["remix:read"], /Remix Studio/);
  assert.equal(keys.DEFAULT_API_KEY_SCOPES.includes("remix:read"), false);
  assert.equal(keys.DEFAULT_API_KEY_SCOPES.includes("remix:write"), false, "write tools need their own, opt-in scope");
});

// ── Tools ──

const REMIX_TOOLS = [
  "list_remix_projects", "get_remix_project", "get_remix_status",
  "list_remix_versions", "get_remix_result", "get_usage_or_credit_status",
];

test("the six read-only Remix tools are registered, read-only, and go through the guard", () => {
  for (const name of REMIX_TOOLS) {
    const at = src.indexOf(`"${name}",`);
    assert.ok(at > 0, `${name} registered`);
    const block = src.slice(at, src.indexOf("server.registerTool(", at + 1) > 0 ? src.indexOf("server.registerTool(", at + 1) : at + 1500);
    assert.match(block, /annotations: read/, `${name} read-only`);
    assert.match(block, new RegExp(`runRemixTool\\(auth, "${name}"`), `${name} uses the guard`);
  }
  assert.match(src, /const read = \{ readOnlyHint: true, openWorldHint: false \} as const;/);
});

test("the guard checks scope, then rate limit, then runs; audits every outcome; hides internals", () => {
  const guard = src.slice(src.indexOf("async function runRemixTool"), src.indexOf("function registerRemixReadTools"));
  const scope = guard.indexOf("auth.scopes.has(access.scope)");
  const limit = guard.indexOf("access.limiter.take(auth.keyId)");
  const run = guard.indexOf("await run()");
  assert.ok(scope > 0 && scope < limit && limit < run, "order: scope → rate limit → run");
  for (const outcome of ["denied_scope", "rate_limited", "ok", "refused", "error"]) {
    assert.match(guard, new RegExp(`audit\\("${outcome}"`), outcome);
  }
  // Only service errors written for people reach the agent; anything else is generic.
  assert.match(guard, /if \(error instanceof ProjectError\)[\s\S]*return failure\(error\.message\)/);
  assert.match(guard, /return failure\("Something went wrong\. Please try again\."\)/);
  // The audit line holds ids and outcome, not arguments' content.
  assert.match(guard, /\["project_id", "job_id", "version_id", "plan_id", "reference_id", "asset_id", "library_asset_id", "subject_id", "expected_max_credits", "expected_credits"\]/);
});

test("tools call the shared adapter as the key owner, never with caller-supplied identity", () => {
  for (const fn of ["agentListProjects", "agentGetProject", "agentGetStatus", "agentListVersions", "agentGetResult", "agentCreditStatus"]) {
    assert.match(src, new RegExp(`${fn}\\(auth\\.ownerId`), fn);
  }
  assert.doesNotMatch(src.slice(src.indexOf("function registerRemixReadTools")), /owner_id|user_id/, "no identity fields in tool inputs");
});

test("write and paid Remix tools live only in the remix:write block (see mcpRemixWriteTools.test.ts)", () => {
  const readBlock = src.slice(src.indexOf("function registerRemixReadTools"), src.indexOf("function registerRemixWriteTools"));
  for (const name of ["confirm_remix_job", "estimate_remix_job", "request_remix_revision", "add_remix_reference"]) {
    assert.ok(!readBlock.includes(`"${name}"`), name);
  }
  assert.ok(!src.includes('"create_remix_job"'), "paid jobs only via estimate → confirm");
});
