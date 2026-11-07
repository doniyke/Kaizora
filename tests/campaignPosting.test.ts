import test from "node:test";
import assert from "node:assert/strict";

const { normalizeCaption, normalizePosting, postTimes, truncate, youtubeTitle, zonedTime } = await import(
  new URL("../lib/campaigns/posting.ts", import.meta.url).href
);
const { previewSize, textPath, watermarkSvg } = await import(
  new URL("../lib/campaigns/watermark.ts", import.meta.url).href
);

test("Instagram keeps 30 hashtags at most", () => {
  const tags = Array.from({ length: 35 }, (_, i) => `#tag${i}`).join(" ");
  const caption = normalizeCaption("instagram", `Morning glow ${tags}`);
  assert.equal((caption.match(/#/g) ?? []).length, 30);
  assert.match(caption, /^Morning glow #tag0/);
});

test("captions are cut without splitting an emoji", () => {
  assert.equal(truncate("ab😀cd", 4), "ab😀…");
  assert.equal(normalizeCaption("tiktok", "x".repeat(3000)).length, 2200);
});

test("YouTube titles come from the caption's first line, without angle brackets", () => {
  assert.equal(youtubeTitle(null, "\n<Glow> routine\nmore", "Fallback"), "Glow routine");
  assert.equal(youtubeTitle("  ", "", "Fallback"), "Fallback");
  assert.equal(youtubeTitle("t".repeat(150), "", "x").length, 100);
});

test("wall-clock times convert in the brand's zone, daylight saving included", () => {
  assert.equal(zonedTime("2026-07-01", "17:00", "America/New_York").toISOString(), "2026-07-01T21:00:00.000Z");
  assert.equal(zonedTime("2026-12-01", "17:00", "America/New_York").toISOString(), "2026-12-01T22:00:00.000Z");
  assert.equal(zonedTime("2026-12-01", "09:30", "Africa/Lagos").toISOString(), "2026-12-01T08:30:00.000Z");
});

test("posts go out from the start date at the set time, spaced, never in the past", () => {
  const plan = normalizePosting({ start_date: "2026-11-02", time: "17:00", timezone: "UTC", spacing_hours: 24 });
  const times = postTimes(plan, 3, new Date("2026-10-30T00:00:00Z"));
  assert.deepEqual(times.map((time: Date) => time.toISOString()), [
    "2026-11-02T17:00:00.000Z",
    "2026-11-03T17:00:00.000Z",
    "2026-11-04T17:00:00.000Z",
  ]);

  const late = postTimes({ ...plan, start_date: null }, 1, new Date("2026-11-02T18:00:00Z"));
  assert.equal(late[0].toISOString(), "2026-11-03T17:00:00.000Z");
});

test("a bad posting plan falls back to safe defaults", () => {
  assert.deepEqual(normalizePosting({ time: "25:99", timezone: "Mars/Base", spacing_hours: -3 }), {
    start_date: null,
    time: "17:00",
    timezone: "UTC",
    spacing_hours: 24,
  });
});

test("the watermark is drawn as paths, tiled across the frame", () => {
  const { d, width } = textPath("KAIZORA · PREVIEW");
  assert.ok(width > 100);
  assert.doesNotMatch(d, /NaN/);
  const svg = watermarkSvg(1080, 1920);
  assert.match(svg, /^<svg[^>]+width="1080" height="1920"/);
  assert.doesNotMatch(svg, /<text/);
  assert.ok((svg.match(/<use /g) ?? []).length > 20);
});

test("preview sizes cap the long edge and stay even", () => {
  assert.deepEqual(previewSize(3840, 2160, 1280), { width: 1280, height: 720 });
  assert.deepEqual(previewSize(1081, 1921, 1280), { width: 720, height: 1280 });
  assert.deepEqual(previewSize(640, 360, 1280), { width: 640, height: 360 });
});

test("sharp renders the watermark without any fonts", async () => {
  const { default: sharp } = await import("sharp");
  const png = await sharp(Buffer.from(watermarkSvg(400, 300))).png().toBuffer();
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.width, 400);
  let drawn = 0;
  for (let i = 3; i < data.length; i += info.channels) if (data[i] > 0) drawn += 1;
  assert.ok(drawn > 400 * 300 * 0.02, `only ${drawn} pixels drawn`);
});
