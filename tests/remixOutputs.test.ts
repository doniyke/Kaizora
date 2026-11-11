import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const bp = await import(new URL("../lib/remix/blueprintRules.ts", import.meta.url).href);
const { buildVersionMetadata, METADATA_SCHEMA } = await import(new URL("../lib/remix/metadataRules.ts", import.meta.url).href);
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

// ── 8.1 Version metadata ────────────────────────────────────

const refs = [
  { id: "r1", role: "product", position: 0, media_type: "image", dna_status: "ready", dna: { subject: "bottle", text_and_logos: ["ACME"] } },
  { id: "r2", role: "environment", position: 1, media_type: "image", dna_status: "ready", dna: { subject: "beach" } },
];
const built = bp.buildBlueprint(
  bp.blueprintInputSchema.parse({ preset: "product", keep: ["product", "logo"], change: { lighting: "sunset" }, instruction: "summer ad" }),
  refs,
);

function metadata(overrides: Record<string, unknown> = {}) {
  return buildVersionMetadata(
    {
      version: {
        id: "v1", number: 2, label: "Sunset", media_type: "image", parent_version_id: "v0", created_at: "2026-10-27T10:00:00Z",
        validation: { product: { method: "ai_visual_check", verdict: "pass", reason: "same bottle" }, logo: { method: "ai_visual_check", verdict: "weak", reason: "blurred" } },
        saved_asset_id: null,
      },
      blueprintId: "b1",
      blueprint: built.blueprint,
      job: { id: "j1", status: "done", attempts: 1, auto_retries_used: 1, reserved_credits: 60, charged_credits: 40, created_at: "2026-10-27T09:59:00Z", finished_at: "2026-10-27T10:00:00Z" },
      steps: [
        { kind: "generate", attempt: 0, provider: "fal", model: "fal-ai/nano-banana-pro/edit", status: "done", started_at: "a", finished_at: "b" },
        { kind: "validate", attempt: 0, provider: null, model: null, status: "done", started_at: "c", finished_at: "d" },
        { kind: "generate", attempt: 1, provider: "fal", model: "fal-ai/nano-banana-pro/edit", status: "done", started_at: "e", finished_at: "f" },
      ],
      references: [
        { id: "r1", role: "product", position: 0, media_type: "image", ownership: "licensed", source_asset_id: "asset-1", duration_seconds: null, voice_consent: null, rights_confirmed_at: null },
      ],
      ...overrides,
    },
    "2026-10-27T12:00:00Z",
  );
}

test("metadata describes the version, its sources, plan, model, checks and credits", () => {
  assert.ok(built.ok);
  const m = metadata();
  assert.equal(m.schema, METADATA_SCHEMA);
  assert.deepEqual(m.version, {
    id: "v1", number: 2, label: "Sunset", mediaType: "image", parentVersionId: "v0",
    createdAt: "2026-10-27T10:00:00Z", savedToLibraryAssetId: null,
  });
  assert.equal(m.blueprint.preset, "product");
  assert.deepEqual(m.blueprint.keep, ["product", "logo"]);
  assert.equal(m.blueprint.change.lighting, "sunset");
  assert.ok(m.blueprint.limitations.length > 0);
  assert.deepEqual(m.generation, {
    provider: "fal", model: "fal-ai/nano-banana-pro/edit", fallbackFrom: [], attempts: 2, automaticRetries: 1,
    startedAt: "2026-10-27T09:59:00Z", finishedAt: "2026-10-27T10:00:00Z",
  });
  assert.equal(m.validation.logo.verdict, "weak");
  assert.deepEqual(m.credits, { reserved: 60, charged: 40 });
});

test("references come from the blueprint, with rights info, and removed ones are flagged", () => {
  const m = metadata();
  assert.equal(m.references.length, 2);
  assert.deepEqual(m.references[0], {
    referenceId: "r1", role: "product", priority: "primary", media: "image", position: 1,
    ownership: "licensed", libraryAssetId: "asset-1", durationSeconds: null, rightsConfirmed: null, voiceConsent: null,
  });
  assert.deepEqual(m.references[1], { referenceId: "r2", role: "environment", priority: "primary", media: "image", position: 2, removedSince: true });
});

test("metadata never carries paths, URLs, prompts, owner ids or secrets", () => {
  const text = JSON.stringify(metadata());
  for (const banned of ["storage_path", "output_path", "owner_id", "http", "token", "secret", "dna"]) {
    assert.ok(!text.toLowerCase().includes(banned), banned);
  }
  assert.ok(!/"prompt"s*:/i.test(text), "no prompt field");
});

test("metadata copes with missing blueprint and job", () => {
  const m = metadata({ blueprint: null, blueprintId: null, job: null, steps: [] });
  assert.equal(m.blueprint, null);
  assert.equal(m.credits, null);
  assert.deepEqual(m.references, []);
  assert.equal(m.generation.model, null);
});

test("wiring: owner-only metadata route, private download, studio button", () => {
  const route = read("../app/api/remix/projects/[id]/versions/[versionId]/metadata/route.ts");
  assert.match(route, /requireRemixUser\(req\)/);
  assert.match(route, /"Cache-Control": "private, no-store"/);
  assert.match(read("../lib/remix/versions.ts"), /if \(!v \|\| v\.owner_id !== userId\) throw new ProjectError\(404, "Version not found\."\);\n\n  const \[bp, job, steps, refs, earlier\]/);
  assert.match(read("../app/remix/studio/[projectId]/CanvasView.tsx"), /\/metadata`/);
});

// ── 8.2 Aspect-ratio variants (centre crops, free) ──────────

const vr = await import(new URL("../lib/remix/variantRules.ts", import.meta.url).href);

test("the four variant shapes from the spec", () => {
  assert.deepEqual([...vr.VARIANT_RATIOS], ["16:9", "9:16", "1:1", "4:5"]);
  assert.equal(vr.isVariantRatio("4:5"), true);
  assert.equal(vr.isVariantRatio("21:9"), false);
  assert.equal(vr.ratioFromSlug(vr.ratioSlug("9:16")), "9:16");
  assert.equal(vr.ratioFromSlug("../x"), null);
});

test("centre crops are the largest fit, centred and even-sized", () => {
  assert.deepEqual(vr.centerCrop(1920, 1080, "9:16"), { left: 657, top: 0, width: 606, height: 1080 });
  assert.deepEqual(vr.centerCrop(1920, 1080, "1:1"), { left: 420, top: 0, width: 1080, height: 1080 });
  assert.deepEqual(vr.centerCrop(1080, 1920, "16:9"), { left: 0, top: 657, width: 1080, height: 606 });
  assert.deepEqual(vr.centerCrop(1024, 1024, "4:5"), { left: 103, top: 0, width: 818, height: 1024 });
  assert.equal(vr.centerCrop(1280, 720, "16:9"), null, "already that shape");
  for (const r of vr.VARIANT_RATIOS) {
    const c = vr.centerCrop(1001, 777, r);
    if (!c) continue;
    assert.ok(c.width % 2 === 0 && c.height % 2 === 0 && c.left + c.width <= 1001 && c.top + c.height <= 777, r);
  }
  assert.throws(() => vr.centerCrop(0, 10, "1:1"));
});

test("variant files live in the owner's folder beside their version", () => {
  assert.equal(vr.variantPath("user-1", "ver-1", "9:16", "mp4"), "user-1/variants/ver-1/9x16.mp4");
});

test("video crop arguments only accept whole numbers", () => {
  const args = vr.videoCropArgs("in.mp4", "out.mp4", { left: 657, top: 0, width: 606, height: 1080 });
  assert.equal(args[args.indexOf("-vf") + 1], "crop=606:1080:657:0");
  assert.throws(() => vr.videoCropArgs("in", "out", { left: 1.5, top: 0, width: 2, height: 2 }));
  assert.throws(() => vr.videoCropArgs("in", "out", { left: 0, top: 0, width: Number.NaN, height: 2 }));
});

test("a real image crop with sharp gives the expected shape", async () => {
  const { default: sharp } = await import("sharp");
  const src = await sharp({ create: { width: 1600, height: 900, channels: 3, background: "#c00" } }).png().toBuffer();
  const rect = vr.centerCrop(1600, 900, "4:5");
  const out = await sharp(src).extract(rect).png().toBuffer();
  const meta = await sharp(out).metadata();
  assert.equal(meta.width, 720);
  assert.equal(meta.height, 900);
});

test("a real video crop with ffmpeg gives the expected shape", async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, readFileSync: readBytes, rmSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const vf = await import(new URL("../lib/remix/videoFrames.ts", import.meta.url).href);
  const { resolveFfmpegPath } = await import(new URL("../lib/remix/ffmpeg.ts", import.meta.url).href);

  const dir = mkdtempSync(join(tmpdir(), "kz-variant-test-"));
  try {
    const file = join(dir, "src.mp4");
    execFileSync(resolveFfmpegPath(), ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=10", "-t", "1", "-pix_fmt", "yuv420p", file]);
    const source = readBytes(file);
    assert.deepEqual(await vf.probeVideoSize(source), { width: 640, height: 360 });
    const rect = vr.centerCrop(640, 360, "9:16");
    const out = await vf.cropVideo(source, (i: string, o: string) => vr.videoCropArgs(i, o, rect));
    assert.deepEqual(await vf.probeVideoSize(out), { width: rect.width, height: 360 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("wiring: owner-only variants route; images and videos only; no credits", () => {
  const route = read("../app/api/remix/projects/[id]/versions/[versionId]/variants/route.ts");
  assert.equal((route.match(/requireRemixUser\(req\)/g) || []).length, 2);
  const lib = read("../lib/remix/variants.ts");
  assert.match(lib, /if \(!data \|\| data\.owner_id !== userId\) throw new ProjectError\(404/);
  assert.match(lib, /Only image and video results can be reframed/);
  assert.doesNotMatch(lib, /reserveCredits|deductCredits|credit/i);
  assert.match(read("../app/remix/studio/[projectId]/VariantsBar.tsx"), /Cropped from this result, not regenerated, so nothing new is invented\. Free\./);
});

// ── 8.3 Poster and keyframes (extracted, free) ──────────────

test("stills: a poster plus exactly the three checked frames", async () => {
  const { CHECKED_FRAME_FRACTIONS } = await import(new URL("../lib/remix/checkRules.ts", import.meta.url).href);
  assert.deepEqual([...vr.STILL_FILES], ["thumbnail.jpg", "poster.jpg", ...CHECKED_FRAME_FRACTIONS.map((f: number) => vr.keyframeFile(f))]);
  assert.equal(vr.THUMBNAIL_WIDTH, 480);
  assert.throws(() => vr.keyframeFile(0.33), /Unknown keyframe/);
  assert.equal(vr.stillPath("u", "v", "poster.jpg"), "u/variants/v/poster.jpg");
});

test("real full-size frame extraction keeps the video's size", async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, readFileSync: readBytes, rmSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { default: sharp } = await import("sharp");
  const vf = await import(new URL("../lib/remix/videoFrames.ts", import.meta.url).href);
  const { resolveFfmpegPath } = await import(new URL("../lib/remix/ffmpeg.ts", import.meta.url).href);

  const dir = mkdtempSync(join(tmpdir(), "kz-stills-test-"));
  try {
    const file = join(dir, "src.mp4");
    execFileSync(resolveFfmpegPath(), ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=1280x720:rate=10", "-t", "2", "-pix_fmt", "yuv420p", file]);
    const frames = await vf.extractVideoFrames(readBytes(file), [0.5, 0.15], null);
    assert.equal(frames.length, 2);
    const meta = await sharp(frames[0]).metadata();
    assert.deepEqual([meta.width, meta.height], [1280, 720], "poster is full size");
    const small = await vf.extractVideoFrames(readBytes(file), [0.5]);
    assert.equal((await sharp(small[0]).metadata()).width, 1024, "check frames stay capped at 1024");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("wiring: owner-only stills route, video only, free, labelled as extracted", () => {
  const route = read("../app/api/remix/projects/[id]/versions/[versionId]/stills/route.ts");
  assert.equal((route.match(/requireRemixUser\(req\)/g) || []).length, 2);
  const lib = read("../lib/remix/variants.ts");
  assert.match(lib, /Thumbnails, posters and keyframes are for image and video results/);
  assert.match(lib, /if \(v\.media_type === "image"\) \{\s+files = \[\["thumbnail\.jpg"/);
  assert.match(read("../app/remix/studio/[projectId]/StillsBar.tsx"), /Frames taken from this video, not new images\. Free\./);
});

// ── 8.4 Audio package ───────────────────────────────────────

test("audio remixes promise one full mix and say stems are a separate step", () => {
  const song = { id: "s", role: "music", position: 0, media_type: "audio", dna_status: "ready", duration_seconds: 30, dna: { kind: "music" } };
  const r = bp.buildBlueprint(bp.blueprintInputSchema.parse({ change: { genre: "jazz" }, output: { type: "audio" } }), [song]);
  assert.ok(r.ok, JSON.stringify(r.conflicts));
  assert.ok(r.blueprint.limitations.includes(bp.AUDIO_PACKAGE_NOTE));
  assert.match(bp.AUDIO_PACKAGE_NOTE, /Stems .* can be split from the result afterwards by AI separation, for a separate charge/);
  assert.match(read("../app/remix/studio/[projectId]/CanvasView.tsx"), /Package: full mix \+ metadata/);
});

// ── 8.5 Files are checked by their bytes ────────────────────

const { sniffMedia, expectMedia } = await import(new URL("../lib/remix/fileSniff.ts", import.meta.url).href);
const bytes = (...parts: Array<string | number[]>) =>
  Uint8Array.from(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)).concat(new Array(16).fill(0)));

test("media is recognised from its first bytes", () => {
  const cases: Array<[Uint8Array, string | null]> = [
    [bytes([0x89], "PNG\r\n"), "image/png"],
    [bytes([0xff, 0xd8, 0xff, 0xe0]), "image/jpeg"],
    [bytes("RIFF", [0, 0, 0, 0], "WEBP"), "image/webp"],
    [bytes([0, 0, 0, 0x18], "ftypisom"), "video/mp4"],
    [bytes([0, 0, 0, 0x18], "ftypqt  "), "video/quicktime"],
    [bytes([0, 0, 0, 0x18], "ftypM4A "), "audio/mp4"],
    [bytes([0x1a, 0x45, 0xdf, 0xa3]), "video/webm"],
    [bytes("RIFF", [0, 0, 0, 0], "WAVE"), "audio/wav"],
    [bytes("ID3"), "audio/mpeg"],
    [bytes([0xff, 0xfb, 0x90]), "audio/mpeg"],
    [bytes("fLaC"), "audio/flac"],
    [bytes("OggS"), "audio/ogg"],
    [bytes("<!doctype html>"), null],
    [bytes("%PDF-1.7"), null],
    [Uint8Array.from([0x89, 0x50]), null],
  ];
  for (const [b, mime] of cases) assert.equal(sniffMedia(b)?.mime ?? null, mime, mime ?? "unknown");
});

test("a file of the wrong kind is refused even with a matching name or type", () => {
  assert.equal(expectMedia(bytes("<html><script>"), "image"), null);
  assert.equal(expectMedia(bytes([0x89], "PNG\r\n"), "video"), null);
  assert.equal(expectMedia(bytes("ID3"), "audio")?.mime, "audio/mpeg");
});
