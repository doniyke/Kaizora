// The last studio actions agents lacked: change a reference's role or correct
// its analysis, rename a result, add photos to / delete a saved character.
// Studio services reused as they are; saved cast stays account-wide (refused
// for client-limited keys like the other cast tools).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const rules = await import(new URL("../lib/remix/agentApiRules.ts", import.meta.url).href);
const scope = await import(new URL("../lib/agency/clientScopeRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const P = "11111111-1111-4111-8111-111111111111";
const R = "22222222-2222-4222-8222-222222222222";

test("inputs", () => {
  const upd = (v: object) => rules.updateReferenceInput.safeParse({ project_id: P, reference_id: R, ...v }).success;
  assert.equal(upd({ role: "product" }), true);
  assert.equal(upd({ dna: { subject: "a bottle" } }), true);
  assert.equal(upd({ voice_consent: "self" }), true);
  assert.equal(upd({}), false, "something must change");
  assert.equal(upd({ voice_consent: "yes" }), false);
  assert.equal(upd({ role: "product", owner_id: P }), false);
  assert.equal(rules.renameVersionInput.safeParse({ project_id: P, version_id: R, label: "" }).success, true, "empty clears");
  assert.equal(rules.renameVersionInput.safeParse({ project_id: P, version_id: R, label: "x".repeat(81) }).success, false, "80 characters, as in the studio");
  assert.equal(rules.renameVersionInput.safeParse({ project_id: P, version_id: R, label: "x".repeat(80) }).success, true);
  assert.equal(rules.castAnglesInput.safeParse({ subject_id: R, project_id: P, reference_ids: [] }).success, false);
  assert.equal(rules.castAnglesInput.safeParse({ subject_id: R, project_id: P, reference_ids: Array(6).fill(R) }).success, false);
  assert.equal(rules.deleteCastInput.safeParse({ subject_id: R }).success, true);
});

test("the studio's own services: role, analysis (validated like the AI's) and consent checks are theirs", () => {
  const api = read("../lib/remix/agentApi.ts");
  assert.match(api, /updateReference\(ownerId, input\.project_id, input\.reference_id, \{\s*role: input\.role,\s*dna: input\.dna,\s*voiceConsent: input\.voice_consent,\s*\}\)/);
  assert.match(api, /shapeReference\(updated as Record<string, unknown>\)/, "safe fields only");
  assert.match(api, /updateVersionLabel\(ownerId, project_id, version_id, label\)/);
  assert.match(api, /addSubjectAngles\(ownerId, input\.subject_id, \{ projectId: input\.project_id, referenceIds: input\.reference_ids \}\)/);
  assert.match(api, /await deleteSubject\(ownerId, subject_id\);/);
});

test("MCP: guarded like the rest; cast tools stay account-wide", () => {
  const s = read("../lib/agency/mcpServer.ts");
  for (const [tool, fn] of [
    ["update_remix_reference", "agentUpdateReference"],
    ["rename_remix_version", "agentRenameVersion"],
    ["add_cast_angles", "agentAddCastAngles"],
    ["delete_saved_cast", "agentDeleteCast"],
  ]) {
    assert.match(s, new RegExp(`runRemixTool\\(auth, "${tool}", args, \\(\\) => ${fn}\\(auth\\.ownerId, args\\), action\\)`), tool);
  }
  assert.match(s.slice(s.indexOf('"delete_saved_cast",')), /destructiveHint: true/);
  assert.match(s.slice(s.indexOf('"update_remix_reference",')), /only if your user confirmed it/);
  for (const t of ["add_cast_angles", "delete_saved_cast"]) assert.ok(scope.ACCOUNT_WIDE_REMIX_TOOLS.has(t), t);
});

test("CLI", () => {
  const cli = read("../cli/kaizora.mjs");
  for (const t of ["update_remix_reference", "rename_remix_version", "add_cast_angles", "delete_saved_cast"]) assert.ok(cli.includes(`"${t}"`), t);
  assert.match(cli, /if \(Object\.keys\(args\)\.length === 2\) throw new CliError\("Give --role, --dna or --voice-consent\."/);
});

test("voice consent can only be recorded on audio, when adding or updating (fixed 2026-11-03)", () => {
  const p = read("../lib/remix/projects.ts");
  const upd = p.slice(p.indexOf("export async function updateReference"));
  assert.match(upd, /if \(target\.media_type !== "audio"\) throw new ProjectError\(400, "Voice consent only applies to audio\."\);/);
  assert.match(p, /if \(ref\.media_type !== "audio"\) throw new ProjectError\(400, "Voice consent only applies to audio\."\);/, "the add path already refused it");
});
