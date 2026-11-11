// Automation: a file's analysis that failed or isn't finished is retried by the app, never handed back to the creator.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("the automatic analysis retries a service hiccup once; a bad file is final", () => {
  const a = read("../lib/remix/autoAnalysis.ts");
  assert.match(a, /if \(error instanceof ProjectError && error\.status < 500\) throw error;/);
  assert.match(a, /ids\.map\(\(id\) => analyzeWithRetry\(userId, projectId, id\)\)/);
});

test("the agent settles open analyses before it answers", () => {
  const c = read("../lib/remix/agentChat.ts");
  assert.match(c, /if \(await settleAnalyses\(userId, projectId, references\)\) \(\{ project, references \} = await loadProject\(userId, projectId\)\);/);
  assert.match(c, /while \(status === "analyzing" && Date\.now\(\) - t < ANALYSIS_WAIT_MS\)/);
});
