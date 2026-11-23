// Multi-model orchestration (v1.0 §28, §31 "Change model"): the best model
// first, the next only when the failure is about that model, never after a
// content refusal; the switch is recorded in the version's metadata.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const orch = await import(new URL("../lib/remix/orchestrationRules.ts", import.meta.url).href);
const cat = await import(new URL("../lib/remix/modelCatalog.ts", import.meta.url).href);
const meta = await import(new URL("../lib/remix/metadataRules.ts", import.meta.url).href);
const bp = await import(new URL("../lib/remix/blueprintRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const err = (status: number | undefined, message = "") => Object.assign(new Error(message), status ? { status } : {});

test("when to move to the next model", () => {
  for (const e of [err(503), err(502), err(500), err(429), err(408), err(undefined, "fetch failed"), err(undefined, "Model temporarily unavailable"), err(422, "Unprocessable: video fps out of range"), err(400, "invalid image size"), err(404, "model not found")]) {
    assert.equal(orch.fallbackDecision(e), "try_next", `${(e as { status?: number }).status} ${e.message}`);
  }
  for (const e of [
    err(422, "Content policy violation"),
    err(400, "Your request was flagged by the safety system"),
    err(undefined, "NSFW content detected"),
    err(401, "Unauthorized"),
    err(403, "Forbidden"),
    err(402, "Insufficient balance"),
    err(undefined, "something odd"),
  ]) {
    assert.equal(orch.fallbackDecision(e), "stop", e.message);
  }
  assert.equal(orch.fallbackDecision(Object.assign(new Error("Unprocessable"), { status: 422, body: { detail: "content_policy_violation" } })), "stop", "the body is read too");
});

test("runWithFallback: best model first; moves on only when allowed; records the switch", async () => {
  const models = [{ endpoint: "a" }, { endpoint: "b" }, { endpoint: "c" }];
  const calls: string[] = [];
  const ok = await orch.runWithFallback(models, async (m: { endpoint: string }) => (calls.push(m.endpoint), `out-${m.endpoint}`));
  assert.deepEqual([ok.result, ok.model.endpoint, ok.fallbackFrom, calls], ["out-a", "a", [], ["a"]]);

  calls.length = 0;
  const switched = await orch.runWithFallback(models, async (m: { endpoint: string }) => {
    calls.push(m.endpoint);
    if (m.endpoint === "a") throw err(503, "down");
    return `out-${m.endpoint}`;
  });
  assert.deepEqual([switched.result, switched.fallbackFrom, calls], ["out-b", ["a"], ["a", "b"]]);

  calls.length = 0;
  await assert.rejects(
    orch.runWithFallback(models, async (m: { endpoint: string }) => {
      calls.push(m.endpoint);
      throw err(422, "Content policy violation");
    }),
    /Content policy/,
  );
  assert.deepEqual(calls, ["a"], "a content refusal is never retried on another model");

  calls.length = 0;
  await assert.rejects(orch.runWithFallback(models, async (m: { endpoint: string }) => (calls.push(m.endpoint), Promise.reject(err(503, `down ${m.endpoint}`)))), /down c/);
  assert.deepEqual(calls, ["a", "b", "c"], "the last error is reported when every model failed");
  await assert.rejects(orch.runWithFallback([], async () => "x"), /No model can run this request/);
});

test("routes: Seedance 2.5 then 2.0 for every studio video; Nano Banana Pro then 2.1 for images", () => {
  const video = cat.routeVideoModels({ imageCount: 3, videoCount: 1, audioCount: 1, aspectRatio: "9:16", resolution: "720p", duration: 15 });
  assert.deepEqual(video.models.map((m: { endpoint: string }) => m.endpoint), ["bytedance/seedance-2.5/reference-to-video", "bytedance/seedance-2.0/reference-to-video"]);
  const image = cat.routeImageModels({ referenceCount: 5, aspectRatio: "4:5", resolution: "2K" });
  assert.deepEqual(image.models.map((m: { endpoint: string }) => m.endpoint), ["fal-ai/nano-banana-pro/edit", "google/nano-banana-2.1/edit"]);
  assert.equal(cat.routeImageModel({ referenceCount: 1, aspectRatio: "1:1", resolution: "1K" }).model.endpoint, "fal-ai/nano-banana-pro/edit");
  assert.equal(cat.routeImageModels({ referenceCount: 15, aspectRatio: "1:1", resolution: "1K" }).ok, false);
});

test("plans up to 15 s can run on the backup model; 20–30 s run on Seedance 2.5 only", () => {
  const L = bp.VIDEO_REFERENCE_LIMITS;
  const backup = cat.SEEDANCE_REFERENCE_TO_VIDEO;
  const main = cat.SEEDANCE_25_REFERENCE_TO_VIDEO;
  assert.ok(L.images <= backup.maxImages && L.videos <= backup.maxVideos && L.audios <= backup.maxAudios && L.total <= backup.maxTotalReferences, "reference counts fit both");
  for (const d of bp.VIDEO_DURATIONS) {
    assert.ok(main.durations.includes(d), `${d}s on 2.5`);
    assert.equal(backup.durations.includes(d), d <= bp.BACKUP_VIDEO_MAX_SECONDS, `${d}s on 2.0`);
  }
  const route = (extra: object) => cat.routeVideoModels({ imageCount: 1, videoCount: 1, aspectRatio: "16:9", resolution: "720p", duration: 10, ...extra }).models.map((m: { endpoint: string }) => m.endpoint);
  assert.deepEqual(route({ videoSeconds: 12 }), [main.endpoint, backup.endpoint], "short: backup available");
  assert.deepEqual(route({ duration: 30 }), [main.endpoint], "30 s output: 2.5 only");
  assert.deepEqual(route({ videoSeconds: 22 }), [main.endpoint], "22 s of reference video: 2.5 only");
  assert.deepEqual(route({ audioSeconds: 20 }), [main.endpoint], "20 s of reference audio: 2.5 only");
  assert.equal(cat.routeVideoModels({ imageCount: 1, videoCount: 1, aspectRatio: "16:9", resolution: "720p", duration: 10, videoSeconds: 40 }).ok, false, "over 30 s: no model");
  for (const m of cat.IMAGE_MODELS) assert.ok(m.maxReferences >= 14 && ["1K", "2K", "4K"].every((r) => m.resolutions.includes(r)), m.endpoint);
  assert.equal(cat.SEEDANCE_25_REFERENCE_TO_VIDEO.supportsSeed, true);
  assert.equal(cat.estimateVideoCostUsd(cat.SEEDANCE_25_REFERENCE_TO_VIDEO, "720p", 10, false), 4.73);
});

test("generators run the whole route; empty answers count as the provider's fault; the switch is recorded", () => {
  for (const [file, route] of [["../lib/remix/falVideoGenerator.ts", "routeVideoModels"], ["../lib/remix/falImageGenerator.ts", "routeImageModels"]]) {
    const s = read(file);
    // With no elements the text route comes first (Charles 2026-11-23); with elements, this route as before.
    assert.match(s, new RegExp(`const route = (fromWords\\s+\\?[\\s\\S]{0,240}?:\\s+)?${route}\\(`), file);
    assert.match(s, /runWithFallback\((route\.models|models), callModel\)/, file);
    assert.match(s, /throw Object\.assign\(new Error\(`\$\{model\.endpoint\} returned no (video|image)\.`\), \{ status: 502 \}\)/, file);
    assert.match(s, /\.\.\.\(run\.fallbackFrom\.length \? \{ fallbackFrom: run\.fallbackFrom \} : \{\}\)/, file);
    assert.match(s, /model: run\.model\.endpoint,/, file);
  }
  assert.match(read("../lib/remix/worker.ts"), /output: \{ fal_requests: falRequests, \.\.\.\(r\.fallbackFrom \? \{ fallback_from: r\.fallbackFrom \} : \{\}\), \.\.\.\(r\.made \? \{ made: r\.made \} : \{\}\) \}/);
  assert.deepEqual(meta.fallbackFromOf({ fallback_from: ["bytedance/seedance-2.5/reference-to-video"] }), ["bytedance/seedance-2.5/reference-to-video"]);
  assert.deepEqual(meta.fallbackFromOf(null), []);
  assert.deepEqual(meta.fallbackFromOf({ fallback_from: "x" }), []);
});

test("image plans with more than 6 photos get an honest warning (never a block)", () => {
  const ref = (i: number) => ({ id: `r${i}`, role: i === 0 ? "character" : "other", position: i, media_type: "image", dna_status: "ready", dna: {} });
  const input = bp.blueprintInputSchema.parse({ instruction: "beach at sunset", output: { type: "image" } });
  const codes = (n: number) => bp.detectConflicts(input, Array.from({ length: n }, (_, i) => ref(i))).map((c: { code: string; severity: string }) => `${c.code}:${c.severity}`);
  assert.ok(!codes(6).some((c: string) => c.startsWith("many_image_references")), "6 photos: no warning");
  assert.ok(codes(7).includes("many_image_references:warning"), "7 photos: a warning, not a block");
  const msg = bp.detectConflicts(input, Array.from({ length: 9 }, (_, i) => ref(i))).find((c: { code: string }) => c.code === "many_image_references").message;
  assert.match(msg, /^9 photos: the image model keeps about 6 at full detail/);
  const video = bp.blueprintInputSchema.parse({ instruction: "walk", output: { type: "video" } });
  assert.ok(!bp.detectConflicts(video, Array.from({ length: 8 }, (_, i) => ref(i))).some((c: { code: string }) => c.code === "many_image_references"), "video plans have their own limits");
});
