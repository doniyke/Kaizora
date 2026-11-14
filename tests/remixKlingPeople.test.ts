// People in videos: Seedance refuses realistic faces, so a photo + consented
// voice becomes a lip-synced talking video (Kling AI Avatar), and any other
// video refused for a likeness is made by Kling 4.0 from the same references.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const k = await import(new URL("../lib/remix/klingRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const ref = (role: string, media: string, position: number) => ({ role, media, position, url: `u-${role}-${position}` });

test("a person's photo + their voice (no video) is a talking avatar", () => {
  const t = k.talkingAvatarSource([ref("voice", "audio", 1), ref("character", "image", 0)]);
  assert.equal(t.image.url, "u-character-0");
  assert.equal(t.voice.url, "u-voice-1");
  assert.equal(k.talkingAvatarSource([ref("character", "image", 0), ref("music", "audio", 1)]), null, "a song is not a voice");
  assert.equal(k.talkingAvatarSource([ref("character", "image", 0), ref("voice", "audio", 1), ref("motion", "video", 2)]), null, "a video is edited instead");
  assert.match(k.buildAvatarInput("i", "a", "He talks about the sneakers").prompt, /keep the face, hair and clothing exactly as in the photo/);
});

test("a likeness refusal goes to Kling with the same references; the song is not sent", () => {
  assert.equal(k.LIKENESS_REFUSAL.test("may contain likenesses of real people or other private information"), true);
  assert.equal(k.LIKENESS_REFUSAL.test("rejected due to a potential copyright violation"), false);
  const input = k.buildKlingReferenceInput({ prompt: "@Image1 dances to @Audio1", imageUrls: ["a"], videoUrls: [], duration: 45, aspectRatio: "4:5", resolution: "480p" });
  assert.equal(input.prompt, "@Image1 dances to the music");
  assert.deepEqual(input.image_urls, ["a"]);
  assert.equal(input.duration, 30, "Kling's limit");
  assert.equal(input.aspect_ratio, "auto", "a shape Kling doesn't offer adapts to the references");
  assert.equal(input.resolution, "720p");
  assert.equal(k.klingReferenceCostUsd(10, "720p", 0), 1.57);
});

test("wiring: avatar first, Seedance next, Kling on a likeness refusal; costs tracked", () => {
  const g = read("../lib/remix/falVideoGenerator.ts");
  assert.ok(g.indexOf("talkingAvatarSource(references)") < g.indexOf("return disclosed(await generateWithSeedance())"));
  assert.match(g, /!LIKENESS_REFUSAL\.test\(error\.message\) \|\| !images\.length\) throw error;/);
  assert.match(g, /audios\[0\] \? await layTrack\(request\.userId, url, audios\[0\]\.url, input\.duration\) : url/);
  const usage = read("../lib/ai/genUsage.ts");
  assert.ok(usage.includes('"kling/v4/reference-to-video"') && usage.includes('"fal-ai/kling-video/ai-avatar/v2/pro"'));
});

test("no silent fallback (§8): every backup is recorded and shown in plain words", async () => {
  const n = await import(new URL("../lib/remix/fallbackNotes.ts", import.meta.url).href);
  assert.equal(n.fallbackNote([]), null, "first choice made it: no note");
  assert.match(n.fallbackNote([n.VIDEO_EDIT_UNAVAILABLE]), /couldn't be edited this time, so a new video was made/);
  assert.match(n.fallbackNote(["seedance (likeness refused)"]), /refused the person's photo/);
  assert.match(n.fallbackNote(["bytedance/seedance-2.5/reference-to-video"]), /backup model made this result/);
  const g = read("../lib/remix/falVideoGenerator.ts");
  assert.match(g, /fallbacks\.push\(VIDEO_EDIT_UNAVAILABLE\);/, "a failed edit is recorded");
  assert.match(g, /return disclosed\(await generateWithSeedance\(\)\);/);
  assert.match(g, /return disclosed\(await makeWithKlingReference\(request, references, lastPrompt, call\)\);/);
  // The note says why when Budget made it another way (videoEditRules budgetEditNote), else which backup ran.
  assert.match(read("../lib/remix/versions.ts"), /note: made\?\.note \?\? fallbackNote\(fallbackFrom\),/);
  assert.match(read("../app/remix/studio/[projectId]/CanvasView.tsx"), /\{detail\.generation\?\.note && <p/);
});
