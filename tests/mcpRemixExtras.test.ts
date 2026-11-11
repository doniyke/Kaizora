// Agents and the CLI get stems, upscaling and the saved cast, with the same
// price-first, confirm-the-exact-amount rule as remix jobs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const rules = await import(new URL("../lib/remix/agentApiRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const P = "11111111-1111-4111-8111-111111111111";
const V = "22222222-2222-4222-8222-222222222222";

test("stems: exactly one source; confirm and the price go together", () => {
  const ok = (v: object) => rules.stemsInput.safeParse({ project_id: P, ...v }).success;
  assert.equal(ok({ version_id: V }), true, "price only");
  assert.equal(ok({ reference_id: V, mode: "six", confirm: true, expected_credits: 10 }), true);
  assert.equal(ok({}), false, "no source");
  assert.equal(ok({ version_id: V, reference_id: V }), false, "two sources");
  assert.equal(ok({ version_id: V, confirm: true }), false, "confirm without the price");
  assert.equal(ok({ version_id: V, expected_credits: 10 }), false, "price without confirm");
  assert.equal(ok({ version_id: V, confirm: false, expected_credits: 10 }), false);
});

test("upscale: image factor XOR video level/target; same confirm rule", () => {
  const ok = (v: object) => rules.upscaleInput.safeParse({ project_id: P, version_id: V, ...v }).success;
  assert.equal(ok({ factor: 2 }), true);
  assert.equal(ok({ level: "premium", target: "4k", confirm: true, expected_credits: 100 }), true);
  assert.equal(ok({}), false);
  assert.equal(ok({ factor: 2, level: "standard" }), false);
  assert.equal(ok({ factor: 3 }), false);
  assert.equal(ok({ factor: 4, confirm: true }), false);
  assert.deepEqual(rules.upscaleOptionsFrom({ factor: 4 }), { kind: "image", factor: 4 });
  assert.deepEqual(rules.upscaleOptionsFrom({ level: "premium" }), { kind: "video", level: "premium", target: "4k" });
});

test("cast inputs: 1-5 references and a name; no identity from the caller", () => {
  assert.equal(rules.saveToCastInput.safeParse({ project_id: P, reference_ids: [V], name: "Maya" }).success, true);
  assert.equal(rules.saveToCastInput.safeParse({ project_id: P, reference_ids: [], name: "Maya" }).success, false);
  assert.equal(rules.saveToCastInput.safeParse({ project_id: P, reference_ids: [V], name: "Maya", owner_id: V }).success, false);
  assert.equal(rules.addCastInput.safeParse({ project_id: P, subject_id: V }).success, true);
});

test("adapter: price first, exact price on confirm, reuses the studio's own services", () => {
  const api = read("../lib/remix/agentApi.ts");
  for (const [fn, tool] of [["agentStems", "split_remix_stems"], ["agentUpscale", "upscale_remix_result"]]) {
    const body = api.slice(api.indexOf(`export async function ${fn}`), api.indexOf("\n}\n", api.indexOf(`export async function ${fn}`)));
    assert.match(body, /if \(!input\.confirm\) \{\s*return \{\s*estimated_credits:/, `${fn}: no confirm → price only`);
    assert.match(body, /checkConfirmation\(credits, input\.expected_credits!\)/, `${fn}: exact price`);
    assert.match(body, new RegExp(`Nothing has been charged\\. Ask the user to approve \\$\\{credits\\} credits, then call ${tool}`));
  }
  assert.match(api, /return createStems\(ownerId, target, input\.mode\)/);
  assert.match(api, /return createUpscale\(ownerId, input\.project_id, input\.version_id, options\)/);
  assert.match(api, /const \{ pendingIds, \.\.\.result \} = await addSubjectToProject\(ownerId, input\.project_id, input\.subject_id\);\s*analyzeSoon\(ownerId, input\.project_id, pendingIds\);/);
});

test("MCP: paid extras need remix:write and use the strict confirm limit; the cast list is read-only", () => {
  const s = read("../lib/agency/mcpServer.ts");
  const writeBlock = s.slice(s.indexOf("function registerRemixWriteTools"));
  for (const tool of ["split_remix_stems", "upscale_remix_result"]) {
    assert.match(writeBlock, new RegExp(`runRemixTool\\(auth, "${tool}", args, \\(\\) => agent\\w+\\(auth\\.ownerId, args\\), confirmAccess\\)`), tool);
    assert.match(writeBlock.slice(writeBlock.indexOf(`"${tool}",`)), /SPENDS CREDITS on confirm/);
  }
  for (const tool of ["save_to_cast", "add_cast_to_project"]) {
    assert.match(writeBlock, new RegExp(`runRemixTool\\(auth, "${tool}", args, \\(\\) => agent\\w+\\(auth\\.ownerId, args\\), action\\)`), tool);
  }
  const readBlock = s.slice(s.indexOf("function registerRemixReadTools"), s.indexOf("function registerRemixWriteTools"));
  assert.match(readBlock, /"list_saved_cast",[\s\S]*annotations: read/);
});

test("CLI: stems and upscale ask before spending; cast commands exist", () => {
  const cli = read("../cli/kaizora.mjs");
  assert.match(cli, /async function paidExtra\(creds, flags, tool, args, describe\)/);
  assert.match(cli, /if \(!process\.stdin\.isTTY\) throw new CliError\("Not confirmed\. Re-run with --yes to approve the price in a script\."/);
  assert.match(cli, /confirm: true, expected_credits: first\.estimated_credits/);
  assert.match(cli, /paidExtra\(creds, flags, "split_remix_stems"/);
  assert.match(cli, /paidExtra\(creds, flags, "upscale_remix_result"/);
  for (const t of ["list_saved_cast", "save_to_cast", "add_cast_to_project"]) assert.ok(cli.includes(`"${t}"`), t);
});
