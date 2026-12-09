// Himanshu via Charles 2026-12-04: "only the previous shot's last frame is used as an image rather than the
// video, and Budget misses this completely… every shot starts from the previous video's actual end."
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const r = await import(new URL("../lib/remix/continuationRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

const SHOT = { promptWithElements: "@Image1 sits down holding @Image2", plainPrompt: "@Image1 sits down holding @Image2", imageUrls: ["person.png", "bottle.png"], audioUrls: [], seconds: 10 };
const OUT = { resolution: "720p", aspectRatio: "9:16", audio: true };
const SOURCES = { frameUrl: "frame.png", tailUrl: "tail.mp4", tailSeconds: 3 };
const model = (id: string, input?: string) => ({ id, input });

test("Budget (WAN 2.7) carries on from the clip itself, not a picture", () => {
  const call = r.continuationCall(model("wan-2-7-reference-to-video", "wan27"), SHOT, { ...OUT, resolution: "480p" }, 7, SOURCES);
  assert.equal(call.endpoint, "fal-ai/wan/v2.7/image-to-video");
  assert.equal(call.mode, "clip");
  assert.equal(call.input.video_url, "tail.mp4");
  assert.equal(call.input.image_url, undefined, "a clip and a first frame can't go together on WAN 2.7");
  assert.equal(call.input.resolution, "720p", "WAN 2.7 has no 480p");
  assert.equal(call.input.duration, 10);
  assert.equal(call.input.seed, 7);
  assert.doesNotMatch(String(call.input.prompt), /@Image/, "no pictures are sent, so no picture labels");
  // A clip too short to send: its last frame is the first frame.
  const short = r.continuationCall(model("wan-2-7-reference-to-video", "wan27"), SHOT, OUT, 7, { ...SOURCES, tailUrl: null, tailSeconds: null });
  assert.equal(short.mode, "start_frame");
  assert.equal(short.input.image_url, "frame.png");
});

test("Standard (Kling v4) starts on the last frame and keeps the elements as pictures", () => {
  const call = r.continuationCall(model("kling-4-reference-to-video", "kling"), { ...SHOT, imageUrls: Array.from({ length: 12 }, (_, i) => `p${i}.png`) }, OUT, undefined, SOURCES);
  assert.equal(call.endpoint, "kling/v4/reference-to-video");
  assert.equal(call.mode, "start_frame");
  assert.equal(call.input.start_image_url, "frame.png");
  assert.equal((call.input.image_urls as string[]).length, 9, "the first frame counts toward Kling's 10 pictures");
  assert.match(String(call.input.prompt), /@Image1/);
});

test("Premium (Seedance 2.5) extends the clip, with the elements; from the frame when there's no clip", () => {
  const call = r.continuationCall(model("seedance-2-5-reference-to-video"), SHOT, OUT, 3, SOURCES);
  assert.equal(call.endpoint, "bytedance/seedance-2.5/reference-to-video");
  assert.equal(call.input.task, "extension");
  assert.deepEqual(call.input.video_urls, ["tail.mp4"]);
  assert.deepEqual(call.input.image_urls, ["person.png", "bottle.png"]);
  assert.equal(call.input.duration, "10");
  assert.equal(call.inputSeconds, 3);
  assert.match(String(call.input.prompt), /^Continue @Video1 from its very last frame/);
  const frameOnly = r.continuationCall(model("seedance-2-5-reference-to-video"), SHOT, OUT, 3, { ...SOURCES, tailUrl: null, tailSeconds: null });
  assert.equal(frameOnly.endpoint, "bytedance/seedance-2.5/image-to-video");
  assert.equal(frameOnly.input.image_url, "frame.png");
});

test("the backups start on the last frame too, in their own field names", () => {
  const seedance2 = r.continuationCall(model("seedance-2-reference-to-video"), SHOT, OUT, 3, SOURCES);
  assert.equal(seedance2.endpoint, "bytedance/seedance-2.0/image-to-video");
  assert.equal(seedance2.input.image_url, "frame.png");
  assert.equal(seedance2.input.seed, undefined, "Seedance 2.0 image-to-video takes no seed");
  const wan3 = r.continuationCall(model("wan-3-reference-to-video", "wan"), SHOT, OUT, 3, SOURCES);
  assert.equal(wan3.endpoint, "alibaba/wan-3.0/image-to-video");
  assert.equal(wan3.input.start_image_url, "frame.png");
  const minimax = r.continuationCall(model("minimax-h3-reference-to-video", "minimax"), SHOT, { ...OUT, resolution: "480p" }, 3, SOURCES);
  assert.equal(minimax.endpoint, "minimax/h3-max/image-to-video");
  assert.equal(minimax.input.image_url, "frame.png");
  assert.equal(minimax.input.resolution, "480P", "Budget's 480p, not 768P ($0.08/s instead of $0.05/s)");
  for (const call of [seedance2, wan3, minimax]) assert.equal(call.mode, "start_frame");
});

test("the end of the previous clip: its last 3 seconds; too short, none", () => {
  assert.deepEqual(r.tailWindow(10), { start: 7, seconds: 3 });
  assert.deepEqual(r.tailWindow(2.5), { start: 0, seconds: 2.5 });
  assert.equal(r.tailWindow(1.2), null);
  assert.equal(r.tailWindow(null), null);
});

test("an extension answered with the old part too keeps only the new part", () => {
  assert.equal(r.newPartStart(13, 10, 3), 3);
  assert.equal(r.newPartStart(10.04, 10, 3), 0);
  assert.equal(r.newPartStart(null, 10, 3), 0);
  assert.equal(r.newPartStart(13, 10, 0), 0);
});

test("the generator continues from the end on every tier, and falls back to the last frame as a picture, said on the version", () => {
  const gen = read("../lib/remix/falVideoGenerator.ts");
  assert.match(gen, /continuation: \{ frameUrl, tailUrl, tailSeconds:/);
  assert.match(gen, /continuationCall\(model,/);
  assert.match(gen, /fallbackFrom: \[CONTINUE_FROM_END_UNAVAILABLE/);
  assert.match(gen, /if \(error instanceof FalLostContactError\) throw error;/);
  assert.match(gen, /const fromWords = references\.length === 0 && !continuing;/, "a continuation never goes to text-to-video");
  assert.match(gen, /const talking = continuing \? null :/);
});
