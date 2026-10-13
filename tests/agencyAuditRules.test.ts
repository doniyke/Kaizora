import test from "node:test";
import assert from "node:assert/strict";

const {
  evaluateAudit,
  healthAfterRepairs,
  hammingDistanceHex,
  differenceHash,
} = await import(new URL("../lib/agency/auditRules.ts", import.meta.url).href);

const classified = "2026-10-01T00:00:00Z";

const video = {
  modality: "video",
  width: 1920,
  height: 1080,
  duration_seconds: 12,
  thumbnail_path: "thumb.jpg",
  classified_at: classified,
  duplicate_of: null,
};

const goodVideoFacts = {
  fetched: true,
  parsed: true,
  container: "mov,mp4,m4a,3gp,3g2,mj2",
  videoCodec: "h264",
  audioCodec: "aac",
  pixelFormat: "yuv420p",
  width: 1920,
  height: 1080,
  durationSeconds: 12,
  hasVideoStream: true,
  hasAudioStream: true,
  tailDecodes: true,
  faststart: true,
};

test("a healthy video has no issues", () => {
  assert.deepEqual(evaluateAudit(video, goodVideoFacts), []);
});

test("a file that cannot be fetched is unreadable and nothing else", () => {
  const issues = evaluateAudit(video, { fetched: false, parsed: false, error: "404" });
  assert.equal(issues.length, 1);
  assert.equal(issues[0].issue, "unreadable");
  assert.equal(issues[0].repair, null);
});

test("corrupt and truncated files are flagged, never auto-repaired", () => {
  const corrupt = evaluateAudit(video, { fetched: true, parsed: false });
  assert.equal(corrupt[0].issue, "corrupt");
  assert.equal(corrupt[0].repair, null);

  const truncated = evaluateAudit(video, { ...goodVideoFacts, tailDecodes: false });
  const issue = truncated.find((i: { issue: string }) => i.issue === "truncated");
  assert.ok(issue);
  assert.equal(issue.severity, "critical");
  assert.equal(issue.repair, null);

  const image = { ...video, modality: "image", duration_seconds: null };
  const cutImage = evaluateAudit(image, {
    fetched: true,
    parsed: true,
    width: 10,
    height: 10,
    endMarkerPresent: false,
  });
  assert.ok(cutImage.some((i: { issue: string }) => i.issue === "truncated"));
});

test("browser-hostile codecs are re-encoded, unless the file is also truncated", () => {
  const prores = evaluateAudit(video, { ...goodVideoFacts, videoCodec: "prores" });
  assert.equal(prores[0].issue, "bad_codec");
  assert.equal(prores[0].repair, "reencode");

  const tenBit = evaluateAudit(video, { ...goodVideoFacts, pixelFormat: "yuv420p10le" });
  assert.equal(tenBit[0].issue, "bad_codec");

  const pcmInMov = evaluateAudit(video, { ...goodVideoFacts, audioCodec: "pcm_s24be" });
  assert.equal(pcmInMov[0].issue, "bad_codec");

  const brokenProres = evaluateAudit(video, {
    ...goodVideoFacts,
    videoCodec: "prores",
    tailDecodes: false,
  });
  const badCodec = brokenProres.find((i: { issue: string }) => i.issue === "bad_codec");
  assert.equal(badCodec.repair, null);
});

test("an MP4 with its index at the end is re-muxed", () => {
  const issues = evaluateAudit(video, { ...goodVideoFacts, faststart: false });
  assert.deepEqual(
    issues.map((i: { issue: string; repair: string }) => [i.issue, i.repair]),
    [["not_streamable", "remux_faststart"]],
  );
});

test("missing metadata, classification and thumbnails are filled in", () => {
  const bare = {
    ...video,
    width: null,
    height: null,
    duration_seconds: null,
    thumbnail_path: null,
    classified_at: null,
  };
  const repairs = evaluateAudit(bare, goodVideoFacts).map(
    (i: { repair: string }) => i.repair,
  );
  assert.deepEqual(repairs.sort(), ["fill_metadata", "reclassify", "regenerate_thumbnail"]);
});

test("near-duplicates are flagged for a person to decide", () => {
  const issues = evaluateAudit(video, goodVideoFacts, { nearDuplicateOf: "other-id" });
  assert.equal(issues.length, 1);
  assert.equal(issues[0].issue, "duplicate");
  assert.equal(issues[0].repair, null);
});

test("health reflects what was left unrepaired", () => {
  const fixable = { issue: "not_streamable", severity: "minor", repair: "remux_faststart", detail: "" };
  const unfixable = { issue: "duplicate", severity: "minor", repair: null, detail: "" };
  assert.equal(healthAfterRepairs([], new Set()), "ok");
  assert.equal(healthAfterRepairs([fixable], new Set([fixable])), "repaired");
  assert.equal(healthAfterRepairs([fixable], new Set()), "flagged");
  assert.equal(healthAfterRepairs([fixable, unfixable], new Set([fixable])), "flagged");
});

test("difference hashes and their distance", () => {
  const gradient = Array.from({ length: 72 }, (_, i) => 255 - (i % 9) * 20);
  const hash = differenceHash(gradient);
  assert.equal(hash, "ffffffffffffffff");
  assert.equal(hammingDistanceHex(hash, hash), 0);
  assert.equal(hammingDistanceHex("ff00", "ff01"), 1);
  assert.equal(hammingDistanceHex("ff", "ffff"), Number.POSITIVE_INFINITY);
  assert.throws(() => differenceHash([1, 2, 3]));
});
