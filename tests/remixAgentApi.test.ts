import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const r = await import(new URL("../lib/remix/agentApiRules.ts", import.meta.url).href);
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const ID = "123e4567-e89b-42d3-a456-426614174000";

// ── Option A: estimate → explicit confirm ──

test("confirm requires the exact estimated amount", () => {
  assert.deepEqual(r.checkConfirmation(60, 60), { ok: true });
  const wrong = r.checkConfirmation(60, 20);
  assert.equal(wrong.ok, false);
  assert.match(wrong.reason, /estimate is 60 credits, not 20/);
  assert.match(r.checkConfirmation(null, 60).reason, /Call estimate_remix_job first/);
});

test("confirm input: confirm must be literally true, keys and ids validated, unknown fields refused", () => {
  const ok = { project_id: ID, plan_id: ID, confirm: true, expected_max_credits: 60, idempotency_key: "agent-run-0001-abcdef" };
  assert.ok(r.confirmJobInput.safeParse(ok).success);
  assert.equal(r.confirmJobInput.safeParse({ ...ok, confirm: "yes" }).success, false);
  assert.equal(r.confirmJobInput.safeParse({ ...ok, confirm: false }).success, false);
  assert.equal(r.confirmJobInput.safeParse({ ...ok, idempotency_key: "short" }).success, false);
  assert.equal(r.confirmJobInput.safeParse({ ...ok, plan_id: "not-a-uuid" }).success, false);
  assert.equal(r.confirmJobInput.safeParse({ ...ok, owner_id: ID }).success, false, "callers can't name an owner");
  const missing: Record<string, unknown> = { ...ok };
  delete missing.expected_max_credits;
  assert.equal(r.confirmJobInput.safeParse(missing).success, false, "the amount is mandatory");
});

test("read inputs are bounded and strict", () => {
  assert.equal(r.listProjectsInput.parse({}).limit, 20);
  assert.equal(r.listProjectsInput.safeParse({ limit: 500 }).success, false);
  assert.equal(r.projectInput.safeParse({ project_id: "../etc" }).success, false);
  assert.equal(r.versionInput.safeParse({ project_id: ID, version_id: ID, extra: 1 }).success, false);
});

// ── Output shaping: only safe fields leave ──

test("references never expose storage paths, buckets, owner ids or internal errors", () => {
  const shaped = r.shapeReference({
    id: ID, role: "character", position: 0, media_type: "image", ownership: "owned", dna_status: "ready", dna: { subject: "x" },
    preview_url: "https://signed.example/a", storage_bucket: "remix-references", storage_path: "user/secret.png",
    owner_id: ID, dna_error: "stack trace…", voice_consent: "written_consent", source_asset_id: null,
  });
  const text = JSON.stringify(shaped);
  for (const banned of ["storage_path", "storage_bucket", "owner_id", "dna_error", "secret.png", "written_consent"]) {
    assert.ok(!text.includes(banned), banned);
  }
  assert.equal(shaped.voice_consent_given, true);
  assert.equal(shaped.preview_url, "https://signed.example/a");
});

test("job status is truthful and hides the raw provider error", () => {
  const s = r.shapeJob({ id: ID, project_id: ID, status: "running", status_detail: "Generating your remix", error: "fal 500 at https://internal", reserved_credits: 60, charged_credits: 0 }, null);
  assert.equal(s.finished, false);
  assert.match(s.next_action, /Check again/);
  assert.ok(!JSON.stringify(s).includes("internal"), "raw error never returned");
  const done = r.shapeJob({ id: ID, status: "done" }, ID);
  assert.equal(done.finished, true);
  assert.equal(done.version_id, ID);
  assert.match(r.shapeJob({ id: ID, status: "failed" }, null).next_action, /refunded/);
});

test("projects and results return only listed fields", () => {
  const p = r.shapeProject({ id: ID, title: "T", source: "upload", owner_id: ID, initial_plan: "internal", created_at: "a", updated_at: "b" });
  assert.deepEqual(Object.keys(p).sort(), ["created_at", "id", "source", "title", "updated_at"]);
  const res = r.shapeResult({ version: { id: ID, media_type: "image", preview_url: "https://signed", output_path: "user/out.png", owner_id: ID }, limitations: ["x"] });
  assert.equal(res.output_url, "https://signed");
  assert.ok(!JSON.stringify(res).includes("out.png") && !JSON.stringify(res).includes("owner_id"));
});

// ── Wiring: same services as the web studio, no business logic of its own ──

test("the adapter calls the same Remix services the web studio uses", () => {
  const api = read("../lib/remix/agentApi.ts");
  for (const fn of ["listProjects(", "loadProject(", "getJob(", "listVersions(", "getVersion(", "getVersionMetadata(", "getBalance(", "createBlueprint(", "createJob("]) {
    assert.ok(api.includes(fn), fn);
  }
  // Credits are only reserved through createJob, after the exact-amount check.
  assert.ok(api.indexOf("checkConfirmation(") < api.indexOf("await createJob("), "confirm check runs before reserving");
  assert.match(api, /plan\.owner_id !== ownerId \|\| plan\.project_id !== input\.project_id/);
  assert.doesNotMatch(api, /reserveCredits|from\("credit/, "no parallel credit logic");
});

test("listProjects only returns the owner's projects", () => {
  const src = read("../lib/remix/projects.ts");
  const fn = src.slice(src.indexOf("export async function listProjects"));
  assert.match(fn, /\.eq\("owner_id", userId\)/);
  assert.match(fn, /Math\.min\(Math\.max\(1, Math\.floor\(limit\)\), 50\)/);
});
