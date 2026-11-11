// Captions for video results (Social preset, §14): transcribed by AI, grouped
// into readable lines, written as SRT/VTT, optionally burned into a copy.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const cap = await import(new URL("../lib/remix/captionRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const words = (text: string, step = 0.4) => text.split(" ").map((t, i) => ({ text: t, start: i * step, end: i * step + step * 0.9 }));

test("the model's word timings are read; broken chunks are dropped", () => {
  const parsed = cap.parseWhisperWords({
    chunks: [
      { timestamp: [0.5, 0.9], text: " Hello" },
      { timestamp: [1.0, null], text: "world" },
      { timestamp: [], text: "lost" },
      { text: "no time" },
      { timestamp: [2, 2.4], text: "   " },
    ],
  });
  assert.deepEqual(parsed, [
    { text: "Hello", start: 0.5, end: 0.9 },
    { text: "world", start: 1, end: 1.4 },
  ]);
  assert.deepEqual(cap.parseWhisperWords(null), []);
});

test("caption lines stay short (≤42 characters, ≤3.5 s), break after sentences and never overlap", () => {
  const cues = cap.groupIntoCues(words("Hello everyone! Today I'm showing you our new summer drink, it's fresh, light and totally delicious. Let's go."));
  assert.equal(cues[0].text, "Hello everyone!", "a sentence end closes the line");
  for (const c of cues) {
    assert.ok(c.text.length <= 42, c.text);
    assert.ok(c.end - c.start <= 3.6, `${c.text}: ${c.end - c.start}s`);
  }
  for (let i = 0; i < cues.length - 1; i++) assert.ok(cues[i].end <= cues[i + 1].start);
  assert.equal(cues.map((c: { text: string }) => c.text).join(" "), "Hello everyone! Today I'm showing you our new summer drink, it's fresh, light and totally delicious. Let's go.", "no word lost");
  assert.deepEqual(cap.groupIntoCues([]), []);
});

test("SRT and VTT use the right time formats", () => {
  const cues = [{ start: 0.3, end: 1.1, text: "Hello" }, { start: 61.25, end: 3725.5, text: "Later" }];
  assert.equal(cap.toSrt(cues), "1\n00:00:00,300 --> 00:00:01,100\nHello\n\n2\n00:01:01,250 --> 01:02:05,500\nLater\n");
  assert.match(cap.toVtt(cues), /^WEBVTT\n\n00:00:00\.300 --> 00:00:01\.100\nHello\n/);
});

test("burned captions: sized to the frame, bundled font, user text can't inject style codes", () => {
  const ass = cap.toAss([{ start: 0, end: 1, text: "Buy {\\b0}now\\N" }], { width: 720, height: 1280 });
  assert.match(ass, /PlayResX: 720\nPlayResY: 1280/);
  assert.match(ass, /Style: Caption,Liberation Sans,43,/, "6% of the short side");
  assert.match(ass, /Dialogue: 0,0:00:00\.00,0:00:01\.00,Caption,,0,0,0,,Buy \\\\b0now\\\\N/, "braces removed, backslashes escaped");
  assert.ok(existsSync(fileURLToPath(new URL("../lib/remix/fonts/LiberationSans-Bold.ttf", import.meta.url))));
  assert.match(read("../lib/remix/fonts/LICENSE_LIBERATION.txt"), /SIL Open Font License/);
  assert.match(read("../next.config.ts"), /"\/api\/remix\/": \[\.\.\.FFMPEG_BINARIES, "\.\/lib\/remix\/fonts\/\*\*\/\*"/, "the font ships with the app");
});

test("requests: word-level timings; the language only when chosen", () => {
  assert.deepEqual(cap.buildWhisperInput("https://x/v.mp4", { burn: true, language: "auto" }), { audio_url: "https://x/v.mp4", task: "transcribe", chunk_level: "word" });
  assert.equal(cap.buildWhisperInput("u", { burn: false, language: "es" }).language, "es");
  assert.equal(cap.captionOptionsSchema.safeParse({ language: "xx" }).success, false);
  assert.equal(cap.captionOptionsSchema.safeParse({ burn: true, extra: 1 }).success, false);
});

test("server: video results only, price set by the superadmin (free until then), refund on failure, honest label", () => {
  const s = read("../lib/remix/captions.ts");
  assert.match(s, /if \(data\.media_type !== "video"\) throw new ProjectError\(422/);
  assert.match(s, /const cost = await getActionCost\(CAPTIONS_ACTION_KEY\)/);
  assert.match(s, /refundCreditReservation\(reservation\.reservationId, "remix captions failed"\)/);
  assert.match(s, /No speech was found in this video/);
  assert.match(s, /takeStorageLock\(REMIX_OUTPUTS_BUCKET, folder, "\.lock"\)/);
  // ffmpeg runs in a private temp folder with relative paths: no user text in the filter.
  assert.match(s, /"-vf", "subtitles=captions\.ass:fontsdir=fonts"/);
  assert.match(s, /cwd: dir/);
  assert.match(cap.CAPTIONS_NOTE, /transcribed by AI .* check the words before publishing/);
  assert.equal(read("../lib/creditPricing.ts").includes("remix_project_captions:"), false, "no built-in price");
  assert.match(read("../supabase/migrations/20261108_remix_captions_price.sql"), /'remix_project_captions', 'remix_project_captions', 0,/);
  assert.match(read("../app/remix/studio/[projectId]/CanvasView.tsx"), /\{tool === "captions" && <CaptionsBar/);
});
