import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const routeSource = readFileSync(
  fileURLToPath(new URL("../app/api/ai-generate/route.ts", import.meta.url)),
  "utf8",
);

test("no usage-tracking call sits unreachable after a response is returned", () => {
  // A return of a response object, then (optionally comments) a track call.
  const unreachable =
    /return NextResponse\.json\(\{[^;]*?\}\);\s*\n(\s*\/\/[^\n]*\n)*\s*track(Fal|Replicate)Usage\(/g;
  const hits = routeSource.match(unreachable) ?? [];
  assert.equal(hits.length, 0, `unreachable tracking calls:\n${hits.join("\n---\n")}`);
});

test("usage tracking does not use a module-level user variable", () => {
  assert.doesNotMatch(routeSource, /\blet\s+_currentRequestUserId\b/);
  assert.match(routeSource, /new AsyncLocalStorage</);
  assert.match(routeSource, /requestUser\.run\(\{ userId \}/);
});

test("every provider model that runs is tracked somewhere", () => {
  const models = [
    "meta/musicgen",
    "suno-ai/bark",
    "lucataco/ace-step",
    "sakemin/musicgen-chord",
    "sakemin/musicgen-remixer",
    "resemble-ai/resemble-enhance",
    "sakemin/audiosr-long-audio",
    "bytedance/flux-pulid",
    "fal-ai/kling-video/v2.1/pro/image-to-video",
    "stability-ai/sdxl",
  ];
  for (const model of models) {
    assert.match(
      routeSource,
      new RegExp(`track(Fal|Replicate)Usage\\("${model.replace(/[/.]/g, "\\$&")}"`),
      `${model} is not tracked`,
    );
  }
});
