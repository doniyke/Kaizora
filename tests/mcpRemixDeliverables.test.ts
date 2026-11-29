// Agents and the CLI reach the studio's deliverables (v1.0 §38: social sizes,
// thumbnail, poster, keyframes), save results to the Library, and keep the
// reference stack tidy — through the studio's own services, free, under the
// same ownership and client limits as every other Remix tool.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const rules = await import(new URL("../lib/remix/agentApiRules.ts", import.meta.url).href);
const variantRules = await import(new URL("../lib/remix/variantRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const P = "11111111-1111-4111-8111-111111111111";
const V = "22222222-2222-4222-8222-222222222222";
const NEW_TOOLS = [
  ["list_remix_deliverables", "agentListDeliverables", "read"],
  ["make_remix_variant", "agentMakeVariant", "action"],
  ["make_remix_stills", "agentMakeStills", "action"],
  ["save_remix_version", "agentSaveVersion", "action"],
  ["reorder_remix_references", "agentReorderReferences", "action"],
  ["remove_remix_reference", "agentRemoveReference", "action"],
] as const;

test("inputs: the studio's own sizes; a full order; no extra fields", () => {
  for (const ratio of variantRules.VARIANT_RATIOS) assert.equal(rules.variantInput.safeParse({ project_id: P, version_id: V, ratio }).success, true, ratio);
  assert.equal(rules.variantInput.safeParse({ project_id: P, version_id: V, ratio: "5:4" }).success, false);
  assert.equal(rules.variantInput.safeParse({ project_id: P, version_id: V, ratio: "1:1", owner_id: P }).success, false);
  assert.equal(rules.reorderInput.safeParse({ project_id: P, order: [V] }).success, true);
  assert.equal(rules.reorderInput.safeParse({ project_id: P, order: [] }).success, false);
  assert.equal(rules.reorderInput.safeParse({ project_id: P, order: Array(15).fill(V) }).success, false);
  assert.equal(rules.removeReferenceInput.safeParse({ project_id: P, reference_id: "x" }).success, false);
});

test("adapter: the studio's own services, nothing re-implemented", () => {
  const api = read("../lib/remix/agentApi.ts");
  assert.match(api, /listVariants\(ownerId, project_id, version_id\), listStills\(ownerId, project_id, version_id\)/);
  assert.match(api, /createVariant\(ownerId, project_id, version_id, ratio\)/);
  assert.match(api, /createStills\(ownerId, project_id, version_id\)/);
  assert.match(api, /saveVersionToLibrary\(ownerId, project_id, version_id\)/);
  assert.match(api, /reorderReferences\(ownerId, project_id, order\)/);
  assert.match(api, /deleteReference\(ownerId, project_id, reference_id\)/);
  assert.match(api, /Listing it on the marketplace is a separate step a person takes\./, "saving never publishes");
});

test("MCP: each tool goes through the shared guard (scope, rate limit, audit, client limit); write tools need remix:write", () => {
  const s = read("../lib/agency/mcpServer.ts");
  for (const [tool, fn, kind] of NEW_TOOLS) {
    const call = kind === "read"
      ? new RegExp(`runRemixTool\\(auth, "${tool}", args, \\(\\) => ${fn}\\(auth\\.ownerId, args\\)\\)`)
      : new RegExp(`runRemixTool\\(auth, "${tool}", args, \\(\\) => ${fn}\\(auth\\.ownerId, args\\), action\\)`);
    assert.match(s, call, tool);
  }
  const remove = s.slice(s.indexOf('"remove_remix_reference",'));
  assert.match(remove, /destructiveHint: true/, "removing is marked destructive for clients that ask first");
  assert.match(s.slice(s.indexOf('"save_remix_version",')), /It does NOT list or publish anything/);
  // 44 library and Remix tools, plus the 7 Enterprise workspace tools (clients, Decision Layer runs, approvals, campaigns).
  assert.equal([...s.matchAll(/server\.registerTool\(\s*"([a-z_]+)"/g)].length, 51);
});

test("CLI: the new commands, with their input checks", () => {
  const cli = read("../cli/kaizora.mjs");
  for (const [tool] of NEW_TOOLS) assert.ok(cli.includes(`"${tool}"`), tool);
  assert.match(cli, /if \(!\["16:9", "9:16", "1:1", "4:5"\]\.includes\(String\(flags\.ratio\)\)\) throw new CliError/);
  assert.match(cli, /if \(refs\.length === 0\) throw new CliError\("List every reference id in the new order\."/);
});
