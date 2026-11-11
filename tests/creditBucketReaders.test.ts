import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

// A user_credits query that leaves a bucket out of its select does not error —
// getCreditBuckets() just reads the missing bucket as 0 and reports a smaller
// balance. The Supabase client is untyped, so tsc cannot see it either. This
// guard makes every file that feeds a user_credits row to getCreditBuckets()
// select the shared CREDIT_BUCKET_COLUMNS list.

// fileURLToPath, not .pathname: on Windows .pathname is "/D:/…", which broke the scan.
const root = fileURLToPath(new URL("..", import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

test("every user_credits reader selects the shared bucket columns", () => {
  const offenders = [...sourceFiles(join(root, "app")), ...sourceFiles(join(root, "lib"))]
    .filter((path) => !path.endsWith("creditBuckets.ts"))
    .filter((path) => {
      const source = readFileSync(path, "utf8");
      return (
        source.includes('from("user_credits")') &&
        source.includes("getCreditBuckets(") &&
        !source.includes("CREDIT_BUCKET_COLUMNS")
      );
    })
    .map((path) => relative(root, path));

  assert.deepEqual(
    offenders,
    [],
    `These files read user_credits into getCreditBuckets() without selecting CREDIT_BUCKET_COLUMNS: ${offenders.join(", ")}`,
  );
});
