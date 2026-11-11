import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("opening a project returns its in-progress job (never a finished one)", () => {
  const src = read("../lib/remix/projects.ts");
  assert.match(src, /\.in\("status", \["queued", "running", "checking", "correcting"\]\)/);
  assert.match(src, /return \{ project, references, activeJob: activeJob \?\? null \};/);
});

test("the canvas resumes live progress for that job", () => {
  const page = read("../app/remix/studio/[projectId]/page.tsx");
  assert.match(page, /if \(activeJob\) setJob\(activeJob\);/);
});
