// Charles 2026-11-30: "The remix studio agent is having issues. I'm requesting a video based on the
// previous version and it keeps generating images"; "Should be able to pull in the previous video version
// to use for reference in order to maintain complete consistency across video clip development."
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const c = await import(new URL("../lib/remix/continueRules.ts", import.meta.url).href);
const bp = await import(new URL("../lib/remix/blueprintRules.ts", import.meta.url).href);
const sa = await import(new URL("../lib/remix/studioAgentRules.ts", import.meta.url).href);
const vr = await import(new URL("../lib/remix/versionRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

// His own requests, shortened to the parts that decide it. Each one made a picture.
const CLIP_2 = [
  `KAIZORA CLIP 2 — THE DETAIL

Continue seamlessly from the final frame of Clip 1.

Maintain the exact same character identity, facial features, hairstyle and outfit established in the previous clip.

Transition into a cinematic close-up of the handbag. Return to a medium shot of Cleo.

Continuity requirement: End with Cleo standing beside the cafe. Her body position should establish a natural starting point for Clip 3.

Duration: 10 seconds. Vertical 9:16. No captions, subtitles, watermarks, or generated logos.`,
  `KAIZORA VIDEO CLIP 2 — CONTINUATION OF CLIP 1

Generate a 10-second VIDEO CLIP. Do not generate a still image, photograph, poster, or static frame.

Use the completed Clip 1 video as the primary visual and continuity reference. Reference its final frames to establish the exact starting point for this new video.

Do not create a slideshow, image sequence, static composition, or single-frame output.

The final frames of Clip 1 must guide the opening frames of Clip 2.

Output: 10-second video, vertical 9:16, photorealistic luxury fashion commercial.`,
  `CLIP 2 — THE PRODUCT SHOWCASE

Duration: 10 seconds
Format: Vertical 9:16
Production Style: Luxury Fashion Commercial / Premium UGC

Video Reference: Clip 1, Version 1 (completed 10-second video)

Use Clip 1, Version 1 as the primary video reference for this generation. The reference must be the actual completed video asset, not a newly generated image or a textual description of the previous clip.

Use the final frames of Version 1 to establish the opening composition and character positioning for this sequence.

Cleo continues her walk from the previous clip, maintaining the same direction of movement.`,
];

const CLEO = { role: "character", media_type: "image", dna_status: "ready", dna: { name: "Cleo" }, duration_seconds: null };
const V1 = "11111111-1111-4111-8111-111111111111";
const plan = (args: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  sa.buildPlanInput(args, { refs: [CLEO, CLEO], mainShape: null, offeredLengths: { "720p": [5, 10, 15], "480p": [5, 10, 15] }, ...extra });

test("each of his three clip 2 requests is a video that continues clip 1", () => {
  const versions = [{ id: V1, media_type: "video", created_at: "2026-11-30T17:25:00Z", job_id: "j1" }];
  for (const request of CLIP_2) {
    assert.equal(c.typeInWords(request), "video", request.slice(0, 40));
    assert.equal(c.wantsContinuation(request), true, request.slice(0, 40));
    assert.deepEqual(c.continueSource(request, versions, null), { id: V1, number: 1 });
    // Planned as written, with no type from the agent: what happened on the day.
    assert.equal(plan({ instruction: request }, { request }).output.type, "video", "a photos-only project still makes the video");
    const input = plan({ instruction: request }, { request, continueFrom: { versionId: V1, output: { type: "video", aspectRatio: "9:16", resolution: "720p" } } });
    assert.equal(input.output.type, "video");
    assert.equal(input.output.aspectRatio, "9:16");
    assert.equal(input.output.duration, 10);
    assert.equal(input.continueFromVersionId, V1);
    assert.ok(bp.blueprintInputSchema.safeParse(input).success);
  }
});

test("the agent's own 'image' never beats a request for a video, and the Type switch beats both", () => {
  assert.equal(plan({ instruction: "x", output_type: "image" }, { request: CLIP_2[1] }).output.type, "video");
  assert.equal(plan({ instruction: "x" }, { request: CLIP_2[1], prefs: { type: "image" } }).output.type, "image");
  const byHand = plan({ instruction: "x" }, { request: CLIP_2[1], prefs: { type: "image" }, continueFrom: { versionId: V1 } });
  assert.equal(byHand.continueFromVersionId, undefined, "a picture set by hand continues nothing");
});

test("a picture or a video, read from the words", () => {
  const video = ["a 10-second ad from this photo", "Turn this photo into a video", "Make a commercial for the bag", "10s UGC, no still images", "don't make a photo, make a video", "Make a video, 35mm film look"];
  const image = ["Make a poster for my video", "a product photo of the bag", "Create a thumbnail", "a still of Cleo in her 30s", "Studio photography of the hair clips"];
  const unsaid = ["Put Cleo in the red dress", "Cleo still walking forward", "a woman in her 30s with hair clips", "an 80s look", "", null];
  for (const words of video) assert.equal(c.typeInWords(words), "video", words);
  for (const words of image) assert.equal(c.typeInWords(words), "image", words);
  for (const words of unsaid) assert.equal(c.typeInWords(words), null, String(words));
});

test("a first clip and a change to a result continue nothing", () => {
  const first = "FORMAT: 10s, 9:16 vertical commercial. 7–10s: Cleo glances toward camera. Continuity: end with Cleo still walking forward, same camera direction and light for the next clip.";
  for (const words of [first, "Make the video brighter", "Make a video of Cleo continuing to dance", "Do not continue from clip 1, start a new story", "a new version of the video", "Make a thumbnail from the last frame of version 1"]) {
    assert.equal(c.wantsContinuation(words), false, words);
  }
  for (const words of ["Now make the next clip", "continue this video", "start where version 2 ends", "pick up where it left off", "Create the next scene"]) {
    assert.equal(c.wantsContinuation(words), true, words);
  }
});

test("the next clip starts from the video named, else the selected one, else the newest", () => {
  const at = (n: number) => `2026-11-30T17:${String(10 + n).padStart(2, "0")}:00Z`;
  const versions = [
    { id: "d", media_type: "video", created_at: at(4), job_id: null }, // a join
    { id: "a", media_type: "image", created_at: at(1), job_id: "j1" },
    { id: "b", media_type: "video", created_at: at(2), job_id: "j2" },
    { id: "c", media_type: "video", created_at: at(3), job_id: "j3" },
  ];
  assert.deepEqual(c.continueSource("start where version 2 ends", versions, "c"), { id: "b", number: 2 }, "as numbered in the studio");
  assert.deepEqual(c.continueSource("Clip 3 continues from the final frame of Clip 2", versions, null), { id: "c", number: 3 }, "clip 2 = the second video generated");
  assert.deepEqual(c.continueSource("now the next clip", versions, "b"), { id: "b", number: 2 });
  assert.deepEqual(c.continueSource("now the next clip", versions, "a"), { id: "d", number: 4 }, "a selected picture can't be continued: the newest video");
  assert.equal(c.continueSource("now the next clip", [versions[1]], "a"), null);
});

test("one take of each clip, never a copy of one", () => {
  const v = (id: string, job_id: string | null, n: number, fidelity: number | null = null, media_type = "video") => ({ id, job_id, media_type, fidelity, created_at: `2026-11-30T17:0${n}:00Z` });
  const ids = (rows: object[]) => c.oneTakePerClip(rows).map((x: { id: string }) => x.id);
  assert.deepEqual(ids([v("join", null, 5), v("2a", "j2", 3), v("1b", "j1", 2, 80), v("1a", "j1", 1, 91), v("2b", "j2", 4), v("pic", "j3", 6, 99, "image")]), ["1a", "2b"]);
  const versions = [v("1a", "j1", 1), v("1b", "j1", 2), v("2a", "j2", 3)];
  assert.equal(c.continueSource("continue from the final frame of clip 2", versions, "1a").id, "2a", "two takes of clip 1 are one clip");
  assert.equal(c.continueSource("continue from the final frame of clip 1", versions, "1a").id, "1a", "the take on the canvas");
});

test("the last frame leads, the source clips stay out, and the model's picture limit holds", () => {
  const ref = (id: string, role: string, position: number, media = "image") => ({ id, role, position, media });
  const frame = ref("frame", "other", -1);
  const refs = [...Array.from({ length: 5 }, (_, i) => ref(`c${i}`, "character", i)), ...Array.from({ length: 4 }, (_, i) => ref(`p${i}`, "product", 5 + i)), ref("o0", "outfit", 9), ref("clip", "motion", 10, "video"), ref("song", "music", 11, "audio")];
  const ids = c.withLastFrame(refs, frame, 9).map((r: { id: string }) => r.id);
  assert.equal(ids[0], "frame");
  assert.ok(!ids.includes("clip"));
  assert.ok(ids.includes("song"));
  assert.equal(ids.filter((id: string) => id !== "song").length, 9);
  for (const lead of ["c0", "p0", "o0"]) assert.ok(ids.includes(lead), `${lead} is the only picture that shows it, or the first`);
});

test("the plan, the render and a later change all keep the clip it continues from", () => {
  const input = bp.blueprintInputSchema.parse({ instruction: "She sits down", output: { type: "video", aspectRatio: "9:16", resolution: "720p", duration: 10 }, continueFromVersionId: V1 });
  const built = bp.buildBlueprint(input, []);
  assert.ok(built.ok);
  assert.deepEqual(built.blueprint.continueFrom, { versionId: V1 });
  assert.ok(!built.blueprint.conflicts.some((x: { code: string }) => x.code === bp.NO_ELEMENTS_CODE), "the earlier clip keeps the person the same");
  assert.equal(vr.blueprintToInput(built.blueprint).continueFromVersionId, V1);
  const worker = read("../lib/remix/worker.ts");
  assert.match(worker, /generator\(\{ userId: job\.owner_id, blueprint, references, attempt, strategy, fal, continueFromUrl \}\)/);
  assert.match(read("../lib/remix/falVideoGenerator.ts"), /if \(request\.continueFromUrl\) return continueClip\(request, request\.continueFromUrl\);/);
  // Someone else's video, or one from another project, can't be continued.
  assert.match(read("../lib/remix/blueprints.ts"), /source\.owner_id !== userId \|\| source\.project_id !== id/);
  assert.match(sa.buildStudioAgentSystemPrompt(), /continue_video=true/);
});
