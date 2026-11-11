// Saved characters and products ("cast"): saved once, reused in any project.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const rules = await import(new URL("../lib/remix/savedSubjectRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const P = "11111111-1111-4111-8111-111111111111";
const R = "22222222-2222-4222-8222-222222222222";

test("inputs: 1-5 references, a name, a known kind; nothing else", () => {
  const ok = (v: object) => rules.createSubjectInput.safeParse(v).success;
  assert.equal(ok({ projectId: P, referenceIds: [R], name: "Maya" }), true);
  assert.equal(ok({ projectId: P, referenceIds: [R], name: "KAIZO bottle", kind: "product" }), true);
  assert.equal(ok({ projectId: P, referenceIds: [], name: "x" }), false);
  assert.equal(ok({ projectId: P, referenceIds: Array(6).fill(R), name: "x" }), false);
  assert.equal(ok({ projectId: P, referenceIds: [R], name: " " }), false);
  assert.equal(ok({ projectId: P, referenceIds: [R], name: "x".repeat(61) }), false);
  assert.equal(ok({ projectId: P, referenceIds: [R], name: "x", kind: "voice" }), false);
  assert.equal(ok({ projectId: P, referenceIds: [R], name: "x", owner_id: P }), false, "no identity from the caller");
});

test("images only, at most 5 photos each", () => {
  assert.equal(rules.subjectFilesProblem([{ media_type: "image" }]), null);
  assert.match(rules.subjectFilesProblem([{ media_type: "video" }]), /Only image references/);
  assert.match(rules.subjectFilesProblem([{ media_type: "image" }, { media_type: "image" }], 4), /up to 5 photos/);
  assert.equal(rules.kindFromRole("product"), "product");
  assert.equal(rules.kindFromRole("motion"), "other");
});

test("private copies live in the owner's own folder; the studio never sees paths", () => {
  assert.equal(rules.savedFilePath("o", "s", 2, "o/upload-123.JPG"), "o/saved/s/2.jpg");
  assert.equal(rules.savedFilePath("o", "s", 0, "o/no-extension"), "o/saved/s/0.png", "no extension → png");
  assert.equal(rules.savedFilePath("o", "s", 1, "o/dir.v2/photo"), "o/saved/s/1.png", "a dot in a folder name is not an extension");
  const shaped = rules.shapeSubject({ id: "s", name: "Maya", kind: "character", files: [{ storage_path: "secret" }, {}], updated_at: "t" });
  assert.deepEqual(shaped, { id: "s", name: "Maya", kind: "character", photos: 2, updated_at: "t" });
  assert.doesNotMatch(JSON.stringify(shaped), /secret/);
});

test("server: owner-only, limits, rights re-checked on use, analysis reused, no orphans", () => {
  const s = read("../lib/remix/savedSubjects.ts");
  assert.match(s, /if \(!data \|\| data\.owner_id !== userId\) throw new ProjectError\(404, "Saved character or product not found\."\)/);
  assert.match(s, /if \(ordered\.some\(\(r\) => !r \|\| r\.owner_id !== userId\)\) throw new ProjectError\(404, "Reference not found\."\)/);
  assert.match(s, /\(count \?\? 0\) >= MAX_SUBJECTS_PER_USER/);
  assert.match(s, /start \+ subject\.files\.length > MAX_REFERENCES_PER_PROJECT/);
  assert.match(s, /lookupRemixRights\(userId, file\.source_asset_id\)[\s\S]*throw new ProjectError\(403/, "Library assets re-checked every time");
  assert.match(s, /dna_status: f\.dna \? "ready" : "pending"/, "saved analysis reused, nothing re-analysed");
  assert.match(s, /rights_confirmed: f\.ownership === "external"/);
  assert.match(s, /\/\/ Never leave an empty saved subject behind\.\s*await supabaseAdmin\.from\("remix_saved_subjects"\)\.delete\(\)/);
  assert.match(s, /f\.storage_path\.startsWith\(`\$\{userId\}\/saved\/\$\{subject\.id\}\/`\)/, "deletes only its own private copies");
});

test("routes require a signed-in creator; the table is owner-read, server-write", () => {
  for (const r of ["../app/api/remix/subjects/route.ts", "../app/api/remix/subjects/[subjectId]/route.ts", "../app/api/remix/projects/[id]/subjects/route.ts"]) {
    assert.match(read(r), /requireRemixUser/, r);
  }
  const sql = read("../supabase/migrations/20261107_remix_saved_subjects.sql");
  assert.match(sql, /enable row level security/);
  assert.match(sql, /for select to authenticated using \(owner_id = auth\.uid\(\)\)/);
  assert.doesNotMatch(sql, /for (insert|update|delete)/);
  const stack = read("../app/remix/studio/[projectId]/ReferenceStack.tsx");
  assert.match(stack, /<CastPicker projectId=\{projectId\} onAdded=\{onChange\} \/>/);
  assert.match(stack, /\{ref\.media_type === "image" && \(\s*<span[^>]*>\s*<SaveToCast/);
});

test("deleting a saved subject keeps photo copies that a project still uses (found in the staging check)", () => {
  const s = read("../lib/remix/savedSubjects.ts");
  const del = s.slice(s.indexOf("export async function deleteSubject"));
  assert.match(del, /\.from\("remix_references"\)[\s\S]*?\.in\("storage_path", own\)/);
  assert.match(del, /if \(useError\) return;/, "unsure → keep everything");
  assert.match(del, /const unused = own\.filter\(\(p\) => !used\.has\(p\)\);/);
  assert.doesNotMatch(del, /remove\(own\)/);
});
