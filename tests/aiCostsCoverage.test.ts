// "I'm not sure if all ai costs are wired in the AI Costs in admin" (2026-11-16). Every fal and
// Replicate model the code calls must have a price (or its usage logs nothing: the loggers skipped
// unpriced models), every call must log, and an unpriced model is still logged at $0 so it shows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const root = new URL("../", import.meta.url).pathname;
const read = (path: string) => readFileSync(join(root, path), "utf8");
const usage = read("lib/ai/genUsage.ts");
const priced = new Set([...usage.matchAll(/^\s+"([^"]+)": \{ provider:/gm)].map((m) => m[1]));

function files(dir: string): string[] {
  return readdirSync(join(root, dir)).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(join(root, path)).isDirectory()) return name === "node_modules" ? [] : files(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}

const MODEL_ID = /["'`]((?:fal-ai|bytedance|kling|alibaba|minimax|google|topaz|mtg|cwalo|microsoft|salesforce|sakemin|meta|lucataco|nightmareai|luma|cjwbw|resemble-ai|stability-ai|suno-ai)\/[a-z0-9._\/-]+)(?::[a-f0-9]{8,})?["'`]/g;

test("every fal and Replicate model the app calls has a price", () => {
  const missing: string[] = [];
  for (const path of [...files("app"), ...files("lib")]) {
    if (/genUsage|ai-costs/.test(path)) continue;
    const source = read(path);
    if (!/fal\.subscribe|falRun|queue\.submit|replicate\.run|endpoint/.test(source)) continue;
    for (const m of source.matchAll(MODEL_ID)) if (!priced.has(m[1])) missing.push(`${m[1]} (${path})`);
  }
  assert.deepEqual([...new Set(missing)], []);
});

test("an unpriced model is still logged, at $0 and with a warning", () => {
  assert.equal(usage.match(/if \(!price\) return;/g), null, "no silent skip");
  assert.equal(usage.match(/const cost_usd = price \? estimateCost\(modelId, meta\) : 0;/g)?.length, 2, "fal and Replicate");
});

test("the audio analysis and image caption calls log their usage", () => {
  const checks: Array<[string, RegExp[]]> = [
    ["app/api/decision-layer/analyze/audio-analysis.ts", [/logReplicateUsage\("mtg\/effnet-discogs"/, /logReplicateUsage\("cwalo\/all-in-one-music-structure-analysis"/]],
    ["app/api/decision-layer/analyze/video-analysis.ts", [/logReplicateUsage\("mtg\/effnet-discogs"/, /logReplicateUsage\("cwalo\/all-in-one-music-structure-analysis"/]],
    ["app/api/marketplace/analyze/audio-analysis.ts", [/logReplicateUsage\("mtg\/effnet-discogs"/, /logReplicateUsage\("cwalo\/all-in-one-music-structure-analysis"/]],
    ["app/api/ai-generate/route.ts", [/trackReplicateUsage\("microsoft\/florence-2-large", 0\)/, /trackReplicateUsage\("salesforce\/blip", 0\)/]],
  ];
  for (const [path, patterns] of checks) for (const p of patterns) assert.match(read(path), p, path);
  const page = read("app/superadmin/ai-costs/page.tsx");
  for (const id of ["cwalo/all-in-one-music-structure-analysis", "mtg/effnet-discogs", "salesforce/blip", "microsoft/florence-2-large"]) {
    assert.equal(page.split(`"${id}"`).length - 1, 2, `${id}: named and priced on AI Costs`);
  }
});
