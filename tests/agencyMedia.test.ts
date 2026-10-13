import test from "node:test";
import assert from "node:assert/strict";

const {
  extensionOf,
  modalityFor,
  mimeTypeFor,
  isArchive,
  shouldSkipEntry,
  folderPathOf,
  joinFolderPath,
  folderTagsFor,
  titleFromFileName,
  safeObjectName,
  libraryObjectPath,
  formatBytes,
} = await import(new URL("../lib/agency/media.ts", import.meta.url).href);

test("extensions are lower-cased and dotfiles have none", () => {
  assert.equal(extensionOf("Hero.JPG"), "jpg");
  assert.equal(extensionOf("Client A/Summer/clip.final.MOV"), "mov");
  assert.equal(extensionOf(".env"), "");
  assert.equal(extensionOf("README"), "");
});

test("a specific MIME type wins, a generic one falls back to the extension", () => {
  assert.equal(modalityFor("whatever.bin", "video/mp4"), "video");
  assert.equal(modalityFor("track.mp3", "application/octet-stream"), "audio");
  assert.equal(modalityFor("deck.pptx", null), "document");
  assert.equal(modalityFor("model.blend", null), "other");
  assert.equal(mimeTypeFor("clip.mov", "application/octet-stream"), "video/quicktime");
  assert.equal(mimeTypeFor("unknown.xyz"), "application/octet-stream");
});

test("zip archives are recognised by name or type", () => {
  assert.equal(isArchive("Campaign.ZIP"), true);
  assert.equal(isArchive("upload", "application/x-zip-compressed"), true);
  assert.equal(isArchive("clip.mp4", "video/mp4"), false);
});

test("archive junk is skipped and real files are kept", () => {
  assert.equal(shouldSkipEntry("__MACOSX/Summer/._hero.jpg"), true);
  assert.equal(shouldSkipEntry("Summer/.DS_Store"), true);
  assert.equal(shouldSkipEntry("Summer/Thumbs.db"), true);
  assert.equal(shouldSkipEntry("Summer/._hero.jpg"), true);
  assert.equal(shouldSkipEntry("Summer/"), true);
  assert.equal(shouldSkipEntry("Summer/hero.jpg"), false);
});

test("folders become normalised, de-duplicated tags", () => {
  assert.equal(folderPathOf("Client A/2025/Summer/hero.jpg"), "Client A/2025/Summer");
  assert.equal(joinFolderPath("Campaign.zip", "Client A/Summer"), "Campaign.zip/Client A/Summer");
  assert.deepEqual(
    folderTagsFor("Campaign.zip/Client_A/Summer  Shoot/client a"),
    ["campaign", "client a", "summer shoot"],
  );
  assert.deepEqual(folderTagsFor(""), []);
});

test("a readable title comes from the file name", () => {
  assert.equal(titleFromFileName("summer_hero-v2.final.jpg"), "Summer hero v2 final");
  assert.equal(titleFromFileName("___.png"), "Untitled");
});

test("object names are safe for Supabase Storage and keep their extension", () => {
  assert.equal(safeObjectName("Café crème — final.JPG"), "Cafe_creme_final.JPG");
  assert.equal(safeObjectName("a/b/c/photo#1.png"), "photo_1.png");
  const long = safeObjectName(`${"x".repeat(300)}.mp4`);
  assert.ok(long.length <= 120);
  assert.ok(long.endsWith(".mp4"));
  assert.equal(
    libraryObjectPath("owner", "import", "abc", "hero shot.jpg"),
    "owner/import/abc-hero_shot.jpg",
  );
});

test("sizes format for people", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(1536), "1.5 KB");
  assert.equal(formatBytes(5 * 1024 ** 3), "5.0 GB");
});
