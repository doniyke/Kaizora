import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

const {
  MAX_REFERENCES_PER_PROJECT,
  checkOwnStoragePath,
  cleanText,
  fileMime,
  isReferenceRole,
  isSupportedReferenceMedia,
  mediaTypeFromMime,
  selectDecisionLayerReferences,
} = await import(new URL("../lib/remix/projectRules.ts", import.meta.url).href);

const ME = "11111111-1111-1111-1111-111111111111";
const OTHER = "22222222-2222-2222-2222-222222222222";

test("media type from mime; images, videos and audio are supported references", () => {
  assert.equal(mediaTypeFromMime("image/png"), "image");
  assert.equal(mediaTypeFromMime("VIDEO/MP4"), "video");
  assert.equal(mediaTypeFromMime("audio/mpeg"), "audio");
  assert.equal(mediaTypeFromMime("application/pdf"), null);
  assert.equal(isSupportedReferenceMedia("image"), true);
  assert.equal(isSupportedReferenceMedia("video"), true);
  assert.equal(isSupportedReferenceMedia("audio"), true);
  assert.equal(isSupportedReferenceMedia(null), false);
});

test("reference roles are a closed list", () => {
  assert.equal(isReferenceRole("character"), true);
  assert.equal(isReferenceRole("product"), true);
  assert.equal(isReferenceRole("admin"), false);
  assert.equal(isReferenceRole(undefined), false);
});

test("users may only reference files in their own folder", () => {
  assert.deepEqual(checkOwnStoragePath(`${ME}/a.png`, ME), { ok: true, path: `${ME}/a.png` });
  assert.equal(checkOwnStoragePath(`${OTHER}/a.png`, ME).ok, false);
  assert.equal(checkOwnStoragePath(`${ME}/../${OTHER}/a.png`, ME).ok, false);
  assert.equal(checkOwnStoragePath(`${ME}//a.png`, ME).ok, false);
  assert.equal(checkOwnStoragePath(`${ME}/a b.png`, ME).ok, false);
  assert.equal(checkOwnStoragePath(`${ME}`, ME).ok, false);
  assert.equal(checkOwnStoragePath(42, ME).ok, false);
  assert.equal(checkOwnStoragePath(`${ME}/${"x".repeat(600)}`, ME).ok, false);
});

test("free text is trimmed and capped", () => {
  assert.equal(cleanText("  hi  ", 10), "hi");
  assert.equal(cleanText("abcdef", 3), "abc");
  assert.equal(cleanText("   ", 10), null);
  assert.equal(cleanText(5, 10), null);
});

test("Decision Layer hand-off keeps own images, videos and audio, reports the rest", () => {
  const { accepted, skipped } = selectDecisionLayerReferences(
    [
      { storagePath: `${ME}/1_0.png`, name: "face.png", content_type: "image/png" },
      { storagePath: `${ME}/1_1.mp4`, name: "clip.mp4", content_type: "video/mp4" },
      { storagePath: `${ME}/1_4.mp3`, name: "song.mp3", content_type: "audio/mpeg" },
      { storagePath: `${ME}/1_5.pdf`, name: "doc.pdf", content_type: "application/pdf" },
      { storagePath: `${OTHER}/1_2.png`, name: "theirs.png", content_type: "image/png" },
      { storagePath: `anonymous/1_3.png`, name: "guest.png", content_type: "image/png" },
      null,
    ],
    ME,
  );
  // Hand-offs from before 2026-11-17 name no bucket: they were in decision-layer-temp.
  assert.deepEqual(accepted, [
    { path: `${ME}/1_0.png`, name: "face.png", media: "image", bucket: "decision-layer-temp" },
    { path: `${ME}/1_1.mp4`, name: "clip.mp4", media: "video", bucket: "decision-layer-temp" },
    { path: `${ME}/1_4.mp3`, name: "song.mp3", media: "audio", bucket: "decision-layer-temp" },
  ]);
  assert.equal(skipped.length, 4);
  assert.match(skipped[0].reason, /Only image, video and audio/);
  assert.match(skipped[1].reason, /another user/);
});

test("Charles 2026-11-17: Decision Layer files go to the studio's own upload bucket and arrive (\"None of the handed-over files can be used\")", () => {
  const { accepted, skipped } = selectDecisionLayerReferences(
    [
      { storagePath: `${ME}/decision-layer/1_0.mov`, name: "ad.mov", content_type: "video/quicktime", bucket: "remix-references" },
      // A file the browser gave no type (or a generic one) is known by its name.
      { storagePath: `${ME}/decision-layer/1_1.mp4`, name: "cut.mp4", content_type: "", bucket: "remix-references" },
      { storagePath: `${ME}/decision-layer/1_2.png`, name: "still.png", content_type: "application/octet-stream", bucket: "remix-references" },
      // Only the two hand-off buckets: anything else is read as the old one (and so is the user's own folder there).
      { storagePath: `${ME}/1_3.png`, name: "x.png", content_type: "image/png", bucket: "remix-outputs" },
    ],
    ME,
  );
  assert.deepEqual(accepted.map((a: { media: string; bucket: string }) => [a.media, a.bucket]), [
    ["video", "remix-references"],
    ["video", "remix-references"],
    ["image", "remix-references"],
    ["image", "decision-layer-temp"],
  ]);
  assert.equal(skipped.length, 0);
  assert.equal(fileMime("", "a.MOV"), "video/quicktime");
  assert.equal(fileMime("image/png", "a.mp4"), "image/png", "a real browser type wins");
  assert.equal(fileMime("application/octet-stream", "notes.txt"), "application/octet-stream");

  const dl = read("../app/decision-layer/page.tsx");
  assert.match(dl, /\.from\("remix-references"\)\s*\.upload\(storagePath, f\.file, \{ contentType: fileMime\(f\.file\.type, f\.file\.name\) \}\)/, "the studio's own upload: no upsert, a real type");
  assert.match(dl, /storagePath = `\$\{userId\}\/decision-layer\//, "in the user's own folder (the bucket's upload rule)");
  assert.match(dl, /bucket: "remix-references",/);
  assert.match(read("../lib/remix/projects.ts"), /uploadedReference\(userId, a\.bucket, a\.path, input\.rightsConfirmed\)/);
});

test("Decision Layer hand-off stops at the reference limit", () => {
  const uploads = Array.from({ length: MAX_REFERENCES_PER_PROJECT + 3 }, (_, i) => ({
    storagePath: `${ME}/1_${i}.png`,
    content_type: "image/png",
  }));
  const { accepted, skipped } = selectDecisionLayerReferences(uploads, ME);
  assert.equal(accepted.length, MAX_REFERENCES_PER_PROJECT);
  assert.equal(skipped.length, 3);
});

test("a malformed hand-off is handled, not thrown", () => {
  assert.deepEqual(selectDecisionLayerReferences(undefined, ME), { accepted: [], skipped: [] });
  assert.deepEqual(selectDecisionLayerReferences("nope", ME), { accepted: [], skipped: [] });
});

const { videoReferenceProblem } = await import(new URL("../lib/remix/projectRules.ts", import.meta.url).href);

test("video references: max 50MB and 30 seconds, length must be readable", () => {
  assert.equal(videoReferenceProblem(10 * 1024 * 1024, 6), null);
  assert.equal(videoReferenceProblem(10 * 1024 * 1024, 20), null, "20 s clips are accepted (Seedance 2.5)");
  assert.match(videoReferenceProblem(60 * 1024 * 1024, 6), /50MB/);
  assert.match(videoReferenceProblem(1024, 31), /30 seconds/);
  assert.match(videoReferenceProblem(1024, null), /could not be read/);
});
