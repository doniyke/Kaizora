import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const { retentionDays } = await import(new URL("../lib/remix/retentionRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("retention defaults to 30 days and never goes below 7", () => {
  assert.equal(retentionDays(undefined), 30);
  assert.equal(retentionDays("abc"), 30);
  assert.equal(retentionDays(0), 30);
  assert.equal(retentionDays(3), 7);
  assert.equal(retentionDays(45.9), 45);
});

test("only unsaved results older than the window are selected", () => {
  const sql = read("../supabase/migrations/20261030_remix_output_retention.sql");
  assert.match(sql, /where o\.bucket_id = 'remix-outputs'/);
  assert.match(sql, /o\.created_at < now\(\) - make_interval\(days => greatest\(7, p_retention_days\)\)/);
  assert.match(sql, /and \(v\.id is null or v\.saved_asset_id is null\)/);
  assert.match(sql, /revoke execute on function public\.remix_expired_outputs\(integer, integer\)\s+from public, anon, authenticated;/);
});

test("saved versions are never deleted, and cleanup runs from the worker", () => {
  const retention = read("../lib/remix/retention.ts");
  assert.match(retention, /\.is\("saved_asset_id", null\)/);
  const worker = read("../lib/remix/worker.ts");
  assert.match(worker, /await maybeRunOutputRetention\(\);/);
});
