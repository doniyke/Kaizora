import test from "node:test";
import assert from "node:assert/strict";

const { strongestLicense, remixRightsFor, checkRemixSource } = await import(
  new URL("../lib/remix/sourceAccess.ts", import.meta.url).href
);

const SUPABASE = "https://proj.supabase.co";
const ME = "11111111-1111-1111-1111-111111111111";
const OTHER = "22222222-2222-2222-2222-222222222222";

const check = (sourceUrl: string, sourceAssetPaths: Array<string | null> = []) =>
  checkRemixSource({ sourceUrl, userId: ME, supabaseUrl: SUPABASE, sourceAssetPaths });

// ── License ranking ───────────────────────────────────────────

test("strongest license wins, retired 'extended' maps to royalty-free", () => {
  assert.equal(strongestLicense(["personal", "commercial"]), "commercial");
  assert.equal(strongestLicense(["commercial", "royalty_free"]), "royalty-free");
  assert.equal(strongestLicense(["extended"]), "royalty-free");
  assert.equal(strongestLicense([null, undefined, "bogus"]), null);
  assert.equal(strongestLicense([]), null);
});

// ── Remix rights ──────────────────────────────────────────────

test("owners can always remix", () => {
  const r = remixRightsFor(true, null, "image");
  assert.equal(r.canRemix, true);
  assert.equal(r.canMakeVideo, true);
});

test("personal-license buyers cannot remix", () => {
  const r = remixRightsFor(false, "personal", "image");
  assert.equal(r.canRemix, false);
  assert.equal(r.canAIRegenerate, false);
  assert.equal(r.canTransform, false);
});

test("commercial and royalty-free buyers can remix", () => {
  assert.equal(remixRightsFor(false, "commercial", "audio").canRemix, true);
  assert.equal(remixRightsFor(false, "royalty-free", "video").canRemix, true);
});

test("non-owners without a license cannot remix", () => {
  assert.equal(remixRightsFor(false, null, "image").canRemix, false);
});

test("video from source only for remixable images", () => {
  assert.equal(remixRightsFor(false, "commercial", "audio").canMakeVideo, false);
  assert.equal(remixRightsFor(false, "commercial", "image").canMakeVideo, true);
});

// ── Source file binding ───────────────────────────────────────

test("a browser-picked file (data URI) is allowed", () => {
  assert.deepEqual(check("data:image/png;base64,AAAA"), { ok: true });
});

test("the source asset's own public file is allowed", () => {
  const path = "uploads/abc/photo.png";
  assert.deepEqual(
    check(`${SUPABASE}/storage/v1/object/public/assets/${path}`, [path]),
    { ok: true },
  );
});

test("encoded paths are compared decoded", () => {
  const path = "uploads/my photo.png";
  assert.deepEqual(
    check(`${SUPABASE}/storage/v1/object/public/assets/uploads/my%20photo.png`, [path]),
    { ok: true },
  );
});

test("another asset's file cannot be paired with this asset", () => {
  const r = check(`${SUPABASE}/storage/v1/object/public/assets/uploads/someone-else.png`, [
    "uploads/abc/photo.png",
  ]);
  assert.equal(r.ok, false);
});

test("assets bucket is refused when there is no source asset (Decision Layer)", () => {
  const r = check(`${SUPABASE}/storage/v1/object/public/assets/uploads/abc/photo.png`, []);
  assert.equal(r.ok, false);
});

test("the user's own temp files are allowed, public or signed", () => {
  assert.deepEqual(
    check(`${SUPABASE}/storage/v1/object/public/decision-layer-temp/${ME}/1_0.png`),
    { ok: true },
  );
  assert.deepEqual(
    check(`${SUPABASE}/storage/v1/object/sign/audio-temp/${ME}/remix-audio-1.mp3?token=abc`),
    { ok: true },
  );
});

test("another user's temp files are refused", () => {
  const r = check(`${SUPABASE}/storage/v1/object/sign/decision-layer-temp/${OTHER}/1_0.png?token=x`);
  assert.equal(r.ok, false);
});

test("path traversal out of the user's folder is refused", () => {
  const r = check(
    `${SUPABASE}/storage/v1/object/public/decision-layer-temp/${ME}/%2E%2E/${OTHER}/x.png`,
  );
  assert.equal(r.ok, false);
});

test("other buckets, other hosts and junk are refused", () => {
  assert.equal(check(`${SUPABASE}/storage/v1/object/public/avatars/${ME}/a.png`).ok, false);
  assert.equal(check(`https://evil.example.com/storage/v1/object/public/assets/x.png`).ok, false);
  assert.equal(check("http://169.254.169.254/latest/meta-data").ok, false);
  assert.equal(check("not a url").ok, false);
  assert.equal(check(`${SUPABASE}/rest/v1/assets`).ok, false);
});
