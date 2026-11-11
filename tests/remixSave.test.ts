import test from "node:test";
import assert from "node:assert/strict";

const { remixLineageFor, remixOutputKind, checkRemixOutput } = await import(
  new URL("../lib/remix/sourceAccess.ts", import.meta.url).href
);

const ME = "11111111-1111-1111-1111-111111111111";
const CREATOR = "33333333-3333-3333-3333-333333333333";
const ROOT = "44444444-4444-4444-4444-444444444444";
const SUPABASE = "https://proj.supabase.co";

const source = (originCreatorId: string | null, originLicense: string | null) => ({
  ownerId: CREATOR,
  originCreatorId,
  originLicense,
});

// ── Lineage (same rules the review page applied client-side) ─────────

test("Decision Layer content: the remixer is the origin", () => {
  assert.deepEqual(
    remixLineageFor({ userId: ME, source: null, isOwner: false, heldLicense: null }),
    { originCreatorId: ME, originLicense: null },
  );
});

test("own asset inherits its own tags", () => {
  assert.deepEqual(
    remixLineageFor({ userId: ME, source: source(ROOT, "commercial"), isOwner: true, heldLicense: null }),
    { originCreatorId: ROOT, originLicense: "commercial" },
  );
  assert.deepEqual(
    remixLineageFor({ userId: ME, source: source(null, null), isOwner: true, heldLicense: null }),
    { originCreatorId: ME, originLicense: null },
  );
});

test("Commercial buyer: original creator stays origin, locked to Commercial", () => {
  assert.deepEqual(
    remixLineageFor({ userId: ME, source: source(null, null), isOwner: false, heldLicense: "commercial" }),
    { originCreatorId: CREATOR, originLicense: "commercial" },
  );
  assert.deepEqual(
    remixLineageFor({ userId: ME, source: source(ROOT, null), isOwner: false, heldLicense: "commercial" }),
    { originCreatorId: ROOT, originLicense: "commercial" },
  );
});

test("Royalty-Free buyer becomes the new origin, not locked", () => {
  assert.deepEqual(
    remixLineageFor({ userId: ME, source: source(ROOT, "commercial"), isOwner: false, heldLicense: "royalty-free" }),
    { originCreatorId: ME, originLicense: null },
  );
});

// ── Output kind ──────────────────────────────────────────────

test("output kind follows the generation mode first", () => {
  assert.equal(remixOutputKind("https://v3.fal.media/x.png", "image", "video"), "video");
  assert.equal(remixOutputKind("https://x/y", "image", "aud2aud"), "audio");
});

test("output kind from data URI mime, then URL, then source", () => {
  assert.equal(remixOutputKind("data:image/jpeg;base64,AA", "audio", "variation"), "image");
  assert.equal(remixOutputKind("https://replicate.delivery/a/out.mp4", "image"), "video");
  assert.equal(remixOutputKind("https://v3.fal.media/files/out", "audio"), "audio");
  assert.equal(remixOutputKind("https://v3.fal.media/files/out", "image"), "image");
});

// ── Which outputs the server will download ──────────────────

const out = (outputUrl: string) => checkRemixOutput({ outputUrl, userId: ME, supabaseUrl: SUPABASE });

test("media data URIs and provider delivery hosts are allowed", () => {
  assert.equal(out("data:image/png;base64,AAAA").ok, true);
  assert.equal(out("data:audio/mpeg;base64,AAAA").ok, true);
  assert.equal(out("https://v3.fal.media/files/abc/out.png").ok, true);
  assert.equal(out("https://fal.media/files/abc/out.mp4").ok, true);
  assert.equal(out("https://replicate.delivery/pbxt/abc/out.mp3").ok, true);
});

test("the user's own temp audio is allowed, others' is not", () => {
  assert.equal(out(`${SUPABASE}/storage/v1/object/sign/audio-temp/${ME}/processed.mp3?token=t`).ok, true);
  assert.equal(out(`${SUPABASE}/storage/v1/object/sign/audio-temp/${CREATOR}/processed.mp3?token=t`).ok, false);
});

test("non-media data URIs, lookalike hosts, http and internal addresses are refused", () => {
  assert.equal(out("data:text/html;base64,PGgxPg==").ok, false);
  assert.equal(out("https://fal.media.evil.com/x.png").ok, false);
  assert.equal(out("https://evilfal.media/x.png").ok, false);
  assert.equal(out("http://v3.fal.media/files/x.png").ok, false);
  assert.equal(out("http://169.254.169.254/latest/meta-data").ok, false);
  assert.equal(out("http://localhost:3000/api/admin").ok, false);
  assert.equal(out(`${SUPABASE}/storage/v1/object/public/assets/someone/else.png`).ok, false);
});
