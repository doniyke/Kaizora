import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const sql = readFileSync(
  fileURLToPath(new URL("../supabase/migrations/20261029_remix_projects.sql", import.meta.url)),
  "utf8",
);

const TABLES = [
  "remix_projects",
  "remix_references",
  "remix_blueprints",
  "remix_jobs",
  "remix_job_steps",
  "remix_versions",
];

test("every remix table has row level security on", () => {
  for (const t of TABLES) {
    assert.match(sql, new RegExp(`alter table public\\.${t} enable row level security;`), t);
  }
});

test("owners may only read; no client insert/update/delete policies exist", () => {
  const policies = [...sql.matchAll(/create policy "[^"]+" on public\.(\w+)\s+for (\w+)/g)];
  assert.ok(policies.length >= 5);
  for (const [, , action] of policies) assert.equal(action, "select");
  for (const t of ["remix_projects", "remix_references", "remix_blueprints", "remix_jobs", "remix_versions"]) {
    assert.match(sql, new RegExp(`on public\\.${t}\\s+for select to authenticated using \\(owner_id = auth\\.uid\\(\\)\\)`), t);
  }
});

test("job steps (providers, models, costs) stay internal", () => {
  assert.doesNotMatch(sql, /create policy "[^"]+" on public\.remix_job_steps/);
});

test("the same request cannot create two jobs", () => {
  assert.match(sql, /constraint remix_jobs_idempotency unique \(owner_id, idempotency_key\)/);
});

test("external references require a rights confirmation", () => {
  assert.match(sql, /check \(ownership <> 'external' or rights_confirmed\)/);
});

test("job claim uses SKIP LOCKED and recovers stalled jobs", () => {
  assert.match(sql, /for update skip locked/);
  assert.match(sql, /heartbeat_at < now\(\) - interval '10 minutes'/);
});

test("partial settle refunds unused credits in reverse spend order", () => {
  const fn = sql.slice(sql.indexOf("function public.kaizora_settle_remix_credits_partial"));
  assert.match(fn, /v_purchased_back := least\(v_res\.purchased_debit, v_return\);/);
  assert.match(fn, /v_subscription_back := least\(v_res\.subscription_debit, v_return - v_purchased_back\);/);
  assert.match(fn, /where id = p_reservation_id and status = 'reserved'\s+for update;/);
});

test("server-only functions are locked down", () => {
  for (const fn of ["claim_remix_jobs(text, integer)", "kaizora_settle_remix_credits_partial(uuid, integer)"]) {
    assert.ok(sql.includes(`revoke execute on function public.${fn}\n  from public, anon, authenticated;`), fn);
  }
});

test("reference uploads are limited to the user's own folder", () => {
  assert.match(sql, /bucket_id = 'remix-references'\s+and \(storage\.foldername\(name\)\)\[1\] = auth\.uid\(\)::text/);
});

test("retry billing defaults are seeded for superadmin to edit", () => {
  for (const key of ["remix_retry_billing_mode", "remix_max_auto_retries", "remix_retry_cost_percent"]) {
    assert.match(sql, new RegExp(`'${key}'`), key);
  }
});
