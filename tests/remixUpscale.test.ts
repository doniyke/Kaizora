// Upscaling results: verified provider requests, honest labels, the same
// money safety as stems (price first, reserve, refund, no double charge).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const up = await import(new URL("../lib/remix/upscaleRules.ts", import.meta.url).href);
const pricing = await import(new URL("../lib/creditPricing.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("only the offered options are accepted", () => {
  const ok = (v: unknown) => up.upscaleOptionsSchema.safeParse(v).success;
  assert.equal(ok({ kind: "video", level: "standard", target: "4k" }), true);
  assert.equal(ok({ kind: "video", level: "premium", target: "1080p" }), true);
  assert.equal(ok({ kind: "image", factor: 4 }), true);
  for (const bad of [{ kind: "video", level: "ultra", target: "4k" }, { kind: "video", level: "standard", target: "8k" }, { kind: "image", factor: 3 }, { kind: "audio" }, { kind: "image", factor: 2, extra: 1 }, null]) {
    assert.equal(ok(bad), false, JSON.stringify(bad));
  }
});

test("video Standard uses ByteDance's AI-video preset; Premium uses Topaz Starlight Precise 2.6", () => {
  const std = up.buildUpscaleInput({ kind: "video", level: "standard", target: "4k" }, "https://x/v.mp4", { width: 1280, height: 720 });
  assert.equal(std.endpoint, "fal-ai/bytedance-upscaler/upscale/video");
  assert.deepEqual(std.input, { video_url: "https://x/v.mp4", target_resolution: "4k", enhancement_preset: "aigc", enhancement_tier: "standard", fidelity: "high", target_fps: 24 });
  const pre = up.buildUpscaleInput({ kind: "video", level: "premium", target: "4k" }, "https://x/v.mp4", { width: 1280, height: 720 });
  assert.equal(pre.endpoint, "topaz/upscale/video/generative");
  assert.equal(pre.input.model, "Starlight Precise 2.6");
  assert.equal(pre.input.upscale_factor, 3, "720 → 2160 on the short side");
  const portrait = up.buildUpscaleInput({ kind: "video", level: "premium", target: "1080p" }, "u", { width: 720, height: 1280 });
  assert.equal(portrait.input.upscale_factor, 1.5, "portrait: the short side reaches 1080");
});

test("images: Text Refine keeps labels and logos sharp; otherwise high fidelity", () => {
  const product = up.buildUpscaleInput({ kind: "image", factor: 2 }, "https://x/i.png", { width: 1024, height: 1024 }, ["product", "logo"]);
  assert.equal(product.endpoint, "topaz/upscale/image/precision");
  assert.equal(product.input.model, "Text Refine");
  assert.equal(product.input.upscale_factor, 2);
  assert.equal(up.buildUpscaleInput({ kind: "image", factor: 4 }, "u", { width: 1, height: 1 }, ["face"]).input.model, "High Fidelity V3");
});

test("sizes and lengths the providers can't take are refused before any charge", () => {
  assert.match(up.upscaleProblem({ kind: "video", level: "standard", target: "4k" }, { width: 1280, height: 720, seconds: 20 }), /up to 15 seconds/);
  assert.match(up.upscaleProblem({ kind: "video", level: "standard", target: "1080p" }, { width: 1920, height: 1080, seconds: 5 }), /already 1080p/);
  assert.equal(up.upscaleProblem({ kind: "video", level: "premium", target: "4k" }, { width: 1280, height: 720, seconds: 5 }), null);
  assert.match(up.upscaleProblem({ kind: "image", factor: 4 }, { width: 4096, height: 4096 }), /72 megapixels/);
  assert.equal(up.upscaleProblem({ kind: "image", factor: 2 }, { width: 1024, height: 1024 }), null);
});

test("file names round-trip; anything else is ignored", () => {
  for (const o of [{ kind: "video", level: "premium", target: "4k" }, { kind: "image", factor: 2 }]) {
    assert.deepEqual(up.optionsFromFileName(up.upscaleFileName(o)), o);
  }
  for (const bad of [".lock-image-2x.png", "image-3x.png", "video-standard-8k.mp4", "../x.mp4"]) assert.equal(up.optionsFromFileName(bad), null);
});

test("prices: superadmin rows with fallbacks; video per started 5 seconds; provider cost logged", () => {
  assert.equal(up.upscaleActionKey({ kind: "image", factor: 2 }), "remix_project_upscale_image");
  assert.equal(up.upscaleActionKey({ kind: "video", level: "premium", target: "4k" }), "remix_project_upscale_video_premium");
  for (const k of ["remix_project_upscale_video_standard", "remix_project_upscale_video_premium", "remix_project_upscale_image"]) {
    // A built-in price: never free (Charles 2026-11-15: "we can't ever lose on credits"; marginRules.ts).
    assert.ok((pricing.getFallbackCreditCost(k) ?? 0) > 0, `${k}: has a built-in price`);
  }
  assert.equal(up.upscaleCostUsd({ kind: "video", level: "standard", target: "4k" }, { width: 1280, height: 720, seconds: 5 }), 0.144);
  assert.equal(up.upscaleCostUsd({ kind: "video", level: "premium", target: "4k" }, { width: 1280, height: 720, seconds: 5 }), 1.3);
  assert.equal(up.upscaleCostUsd({ kind: "image", factor: 4 }, { width: 1024, height: 1024 }), 0.08);
  const server = read("../lib/remix/upscale.ts");
  assert.match(server, /unit \* upscaleVideoBlocks\(seconds\)/, "per started 5 seconds (upscaleRules.ts)");
  assert.equal(up.upscaleVideoBlocks(5), 1);
  assert.equal(up.upscaleVideoBlocks(5.5), 2);
});

test("server: price first, reserve before the call, refund on failure, once per option, labelled", () => {
  const s = read("../lib/remix/upscale.ts");
  assert.ok(s.indexOf("upscaleProblem(options") < s.indexOf("reserveCredits("), "refusals before any charge");
  assert.ok(s.indexOf("reserveCredits(") < s.indexOf("fal.subscribe("));
  assert.match(s, /catch \(error\)[\s\S]*refundCreditReservation\(reservation\.reservationId, "remix upscale failed"\)/);
  assert.match(s, /if \(existing\) return \{ upscale: existing, charged: 0 \}/);
  assert.match(s, /if \(!\(await takeStorageLock\(REMIX_OUTPUTS_BUCKET, folder, lock\)\)\)/, "one run per option across servers");
  assert.match(read("../lib/remix/storageLock.ts"), /upload\(path, body, \{ contentType: "application\/json", upsert: false \}\)/, "create-only marker");
  assert.match(s, /expectMedia\(buffer, options\.kind\)/);
  assert.match(s, /if \(options\.kind !== v\.media_type\)/);
  assert.match(up.UPSCALE_NOTE, /Upscaled by AI from this result: sharper and larger, not regenerated/);
  const save = read("../lib/remix/saveVersion.ts");
  assert.match(save, /await saveUpscalesToAsset\(ownerId, versionId, assetId\)\.catch/, "copied to the Library, never failing the save");
  const route = read("../app/api/remix/projects/[id]/versions/[versionId]/upscale/route.ts");
  assert.match(route, /requireRemixUser/);
  const bar = read("../app/remix/studio/[projectId]/UpscaleBar.tsx");
  assert.match(bar, /credits=\{price\}/);
  assert.match(read("../app/remix/studio/[projectId]/ToolKit.tsx"), /Use \{credits\} credits\?/, "a priced run asks once");
});
