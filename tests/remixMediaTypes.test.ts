import test from "node:test";
import assert from "node:assert/strict";

const { storedMediaType } = await import(new URL("../lib/remix/mediaTypes.ts", import.meta.url).href);

test("keeps a known mime that matches the expected kind", () => {
  assert.deepEqual(storedMediaType("image", "image/jpeg"), { mime: "image/jpeg", ext: "jpg" });
  assert.deepEqual(storedMediaType("audio", "AUDIO/WAV"), { mime: "audio/wav", ext: "wav" });
});

test("falls back to the kind's default for missing, generic or mismatched mimes", () => {
  assert.deepEqual(storedMediaType("image", null), { mime: "image/png", ext: "png" });
  assert.deepEqual(storedMediaType("video", "application/octet-stream"), { mime: "video/mp4", ext: "mp4" });
  assert.deepEqual(storedMediaType("image", "video/mp4"), { mime: "image/png", ext: "png" });
  assert.deepEqual(storedMediaType("image", "image/x-unknown"), { mime: "image/png", ext: "png" });
});
