import test from "node:test";
import assert from "node:assert/strict";

const {
  aspectLabel,
  evaluateDeliveryFormat,
  formatTags,
  intendedFormat,
  parseEbur128Summary,
  resolutionClass,
} = await import(new URL("../lib/agency/deliveryFormat.ts", import.meta.url).href);
const { healthAfterRepairs } = await import(new URL("../lib/agency/auditRules.ts", import.meta.url).href);

const SOCIAL = { minResolution: "none", loudnessTarget: "social" } as const;

test("aspectLabel snaps near-standard shapes and leaves odd ones out", () => {
  assert.equal(aspectLabel(1080, 1920), "9:16");
  assert.equal(aspectLabel(1088, 1920), "9:16");
  assert.equal(aspectLabel(3840, 2160), "16:9");
  assert.equal(aspectLabel(1080, 1350), "4:5");
  assert.equal(aspectLabel(2048, 2048), "1:1");
  assert.equal(aspectLabel(1000, 370), null);
  assert.equal(aspectLabel(null, 1080), null);
});

test("resolutionClass goes by the long edge", () => {
  assert.equal(resolutionClass(2160, 3840), "4k");
  assert.equal(resolutionClass(3840, 1600), "4k");
  assert.equal(resolutionClass(1920, 1080), "1080p");
  assert.equal(resolutionClass(1280, 720), "720p");
  assert.equal(resolutionClass(640, 480), "sd");
});

test("formatTags describe motion, stills and audio", () => {
  assert.deepEqual(formatTags({ modality: "video", width: 1080, height: 1920 }), ["motion", "9:16", "1080p"]);
  assert.deepEqual(formatTags({ modality: "image", width: 6000, height: 4000 }), ["still", "3:2", "4k"]);
  assert.deepEqual(formatTags({ modality: "image", width: 1000, height: 370 }), ["still", "landscape", "sd"]);
  assert.deepEqual(formatTags({ modality: "audio", width: null, height: null }), ["audio"]);
  assert.deepEqual(formatTags({ modality: "document", width: null, height: null }), []);
});

test("intendedFormat reads placement words and ratios from names", () => {
  assert.equal(intendedFormat("Acme/Summer_Reels", "cut01.mp4").aspect, "9:16");
  assert.equal(intendedFormat("Acme/Launch", "hero_9x16_v2.mp4").aspect, "9:16");
  assert.equal(intendedFormat("Acme/YouTube cuts", "hero.mp4").aspect, "16:9");
  assert.equal(intendedFormat("Feed", "post_4x5.jpg").aspect, "4:5");
  assert.equal(intendedFormat("Stills/Macro 4K", "ring.jpg").needs4k, true);
});

test("intendedFormat ignores look-alikes and contradictions", () => {
  assert.equal(intendedFormat("Storyboards", "frame.png").aspect, null);
  assert.equal(intendedFormat("Shots", "Shot_1_1.jpg").aspect, null);
  assert.equal(intendedFormat("Camera", "IMG_2160.jpg").needs4k, false);
  assert.equal(intendedFormat("Reels vs YouTube", "a.mp4").aspect, null);
  assert.equal(intendedFormat("", "").aspect, null);
});

test("a landscape video in a Reels folder is flagged as the wrong shape", () => {
  const issues = evaluateDeliveryFormat(
    { modality: "video", width: 1920, height: 1080, folderPath: "Acme/Reels", fileName: "a.mp4", loudness: null },
    SOCIAL,
  );
  assert.equal(issues.length, 1);
  assert.equal(issues[0].issue, "wrong_aspect");
  assert.match(issues[0].detail, /vertical \(9:16\).*16:9/);
});

test("resolution is checked against 4K names and the account minimum", () => {
  const named = evaluateDeliveryFormat(
    { modality: "image", width: 1920, height: 1280, folderPath: "Stills/Macro 4K", fileName: "a.jpg", loudness: null },
    SOCIAL,
  );
  assert.deepEqual(named.map((i: { issue: string }) => i.issue), ["low_resolution"]);

  const minimum = evaluateDeliveryFormat(
    { modality: "video", width: 1280, height: 720, folderPath: "", fileName: "a.mp4", loudness: null },
    { minResolution: "hd", loudnessTarget: "off" },
  );
  assert.match(minimum[0].detail, /1080p.*Settings/);

  const fine = evaluateDeliveryFormat(
    { modality: "video", width: 3840, height: 2160, folderPath: "4K", fileName: "a.mp4", loudness: null },
    { minResolution: "4k", loudnessTarget: "off" },
  );
  assert.deepEqual(fine, []);
});

test("loudness is judged against the account's target", () => {
  const check = (integrated: number, truePeak: number | null, target: "social" | "broadcast" | "off" = "social") =>
    evaluateDeliveryFormat(
      { modality: "audio", width: null, height: null, folderPath: "", fileName: "a.wav", loudness: { integrated, truePeak } },
      { minResolution: "none", loudnessTarget: target },
    );
  assert.deepEqual(check(-14.5, -1.5), []);
  assert.match(check(-21, -6)[0].detail, /Too quiet at -21 LUFS/);
  assert.match(check(-8, -2)[0].detail, /Too loud at -8 LUFS/);
  assert.match(check(-14, 0.4)[0].detail, /Peaks at 0.4 dBTP/);
  assert.match(check(-14, -2, "broadcast")[0].detail, /EBU R128/);
  assert.deepEqual(check(-30, -10, "off"), []);
  assert.deepEqual(check(-80, null), [], "near-silence isn't judged");
});

test("advisory format issues don't flag a file's health", () => {
  const advisory = { issue: "wrong_aspect", severity: "minor", repair: null, detail: "" };
  const real = { issue: "truncated", severity: "critical", repair: null, detail: "" };
  assert.equal(healthAfterRepairs([advisory], new Set()), "ok");
  assert.equal(healthAfterRepairs([advisory, real], new Set()), "flagged");
});

test("parseEbur128Summary reads integrated loudness and true peak", () => {
  const stderr = `[Parsed_ebur128_0 @ 0x1] Summary:

  Integrated loudness:
    I:         -16.3 LUFS
    Threshold: -26.5 LUFS

  Loudness range:
    LRA:         5.1 LU

  True peak:
    Peak:       -0.7 dBFS`;
  assert.deepEqual(parseEbur128Summary(stderr), { integrated: -16.3, truePeak: -0.7 });
  assert.equal(parseEbur128Summary("no summary here"), null);
  assert.equal(parseEbur128Summary("Summary:\n  I:  -inf LUFS"), null);
});
