import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const { transformOutputSize, normalizeRotation, TRANSFORM_MAX_SIDE } = await import(
  new URL("../lib/remix/transformGeometry.ts", import.meta.url).href
);
const { remixOutputKind } = await import(new URL("../lib/remix/sourceAccess.ts", import.meta.url).href);

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("rotation normalises to quarter turns", () => {
  assert.equal(normalizeRotation(0), 0);
  assert.equal(normalizeRotation(90), 90);
  assert.equal(normalizeRotation(360), 0);
  assert.equal(normalizeRotation(450), 90);
  assert.equal(normalizeRotation(-90), 270);
});

test("unrotated 100% keeps the original size", () => {
  assert.deepEqual(transformOutputSize(800, 600, 0, 100), {
    drawWidth: 800, drawHeight: 600, canvasWidth: 800, canvasHeight: 600,
  });
});

test("90° and 270° swap the canvas sides; 180° does not", () => {
  const r90 = transformOutputSize(800, 600, 90, 100);
  assert.equal(r90.canvasWidth, 600);
  assert.equal(r90.canvasHeight, 800);
  const r270 = transformOutputSize(800, 600, 270, 100);
  assert.equal(r270.canvasWidth, 600);
  const r180 = transformOutputSize(800, 600, 180, 100);
  assert.equal(r180.canvasWidth, 800);
});

test("output size scales with the percentage", () => {
  const half = transformOutputSize(800, 600, 0, 50);
  assert.equal(half.canvasWidth, 400);
  assert.equal(half.canvasHeight, 300);
  const double = transformOutputSize(800, 600, 0, 200);
  assert.equal(double.canvasWidth, 1600);
});

test("output never exceeds the max side and keeps the aspect ratio", () => {
  const big = transformOutputSize(4000, 2000, 0, 200);
  assert.equal(big.canvasWidth, TRANSFORM_MAX_SIDE);
  assert.equal(big.canvasHeight, TRANSFORM_MAX_SIDE / 2);
});

test("a stored transform result is saved as an image", () => {
  const url = "https://p.supabase.co/storage/v1/object/sign/remix-outputs/u/1a2b.png?token=t";
  assert.equal(remixOutputKind(url, "image", "transform"), "image");
});

test("transform route checks rights, images only, and decodes the PNG", () => {
  const route = read("../app/api/remix/transform/route.ts");
  assert.match(route, /requireRemixUser\(req\)/);
  assert.match(route, /lookup\.rights\.canTransform/);
  assert.match(route, /content_type !== "image"/);
  assert.match(route, /meta\.format !== "png"/);
});

test("save keeps transform settings and tags the remix type", () => {
  const save = read("../app/api/remix/save/route.ts");
  for (const key of ["rotation", "flipH", "flipV", "scale"]) {
    assert.match(save, new RegExp(`"${key}",`));
  }
  assert.match(save, /remixData\.mode === "transform" \? "transform" : "ai_regenerate"/);
});
