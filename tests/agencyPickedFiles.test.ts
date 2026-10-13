import test from "node:test";
import assert from "node:assert/strict";

const { normalizePickedFiles, isGoogleWorkspaceFile, MAX_PICKED_FILES } = await import(
  new URL("../lib/agency/connectors/pickedFiles.ts", import.meta.url).href
);

const id = (n: number) => `1AbCdEfGhIjKlMnOp${String(n).padStart(4, "0")}`;

test("picked files are kept with their name, type and size", () => {
  const files = normalizePickedFiles([
    { id: id(1), name: " hero.jpg ", mimeType: "image/jpeg", sizeBytes: "2048" },
    { id: id(2), name: "", mimeType: "video/mp4" },
  ]);
  assert.deepEqual(files, [
    { id: id(1), name: "hero.jpg", mimeType: "image/jpeg", sizeBytes: 2048 },
    { id: id(2), name: id(2), mimeType: "video/mp4", sizeBytes: null },
  ]);
});

test("folders, duplicates and malformed ids are dropped", () => {
  const files = normalizePickedFiles([
    { id: id(1), name: "a.jpg" },
    { id: id(1), name: "a again.jpg" },
    { id: id(2), name: "Campaign", mimeType: "application/vnd.google-apps.folder" },
    { id: "../../etc/passwd", name: "x" },
    { id: "short", name: "x" },
    null,
    "not an object",
  ]);
  assert.deepEqual(files.map((file: { id: string }) => file.id), [id(1)]);
  assert.deepEqual(normalizePickedFiles("nope"), []);
});

test("one import carries at most the limit", () => {
  const many = Array.from({ length: MAX_PICKED_FILES + 10 }, (_, i) => ({ id: id(i), name: `${i}.jpg` }));
  assert.equal(normalizePickedFiles(many).length, MAX_PICKED_FILES);
});

test("Google Docs, Sheets and Slides are recognised", () => {
  assert.equal(isGoogleWorkspaceFile("application/vnd.google-apps.document"), true);
  assert.equal(isGoogleWorkspaceFile("image/png"), false);
  assert.equal(isGoogleWorkspaceFile(null), false);
});
