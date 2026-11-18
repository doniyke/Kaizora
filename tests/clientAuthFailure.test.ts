// A slow or dropped connection must never sign a user out as "session expired";
// real auth errors still do.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const src = readFileSync(fileURLToPath(new URL("../lib/clientAuthFailure.ts", import.meta.url)), "utf8");

test("network failures are not auth failures; real ones still are", () => {
  assert.match(src, /if \(isNetworkFailure\(error\)\) return false;/);
  assert.ok(src.indexOf("error.status === 401") < src.indexOf("isNetworkFailure(error)) return false"), "401/403 still sign out first");
  assert.match(src, /error\.name === "AuthRetryableFetchError" \|\| error\.status === 0/);
  for (const p of ["failed to fetch", "fetch failed", "network", "timeout"]) assert.ok(src.includes(`"${p}"`), p);
});

test("a signed-out visitor is not an expired session (every guest was sent to login)", async () => {
  assert.match(src, /if \(error\.name === "AuthSessionMissingError" \|\| \/auth session missing\/i\.test\(error\.message \|\| ""\)\) return false;/);
  assert.ok(src.indexOf("AuthSessionMissingError\" ||") < src.indexOf("error.status === 401"), "checked before the status and word patterns");
});
