// Absolute consistency: a remixed video is the original EDITED (only the
// requested changes), not a new video. Generating is the fallback.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const e = await import(new URL("../lib/remix/videoEditRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const ref = (role: string, media: string, position: number, durationSeconds?: number) => ({ role, media, position, url: `u-${role}`, durationSeconds });

test("the first video reference is the clip to edit (at least 3 s)", () => {
  assert.equal(e.editSource([ref("character", "image", 0), ref("motion", "video", 1, 17)])?.role, "motion");
  assert.equal(e.editSource([ref("character", "image", 0)]), null, "no video: generate instead");
  assert.equal(e.editSource([ref("motion", "video", 0, 2)]), null, "too short to edit");
});

test("a clip is not edited when a clearly longer video is asked for: a new one is made at that length (Charles 2026-11-11)", () => {
  const clip = [ref("motion", "video", 0, 5.06), ref("product", "image", 1)];
  assert.equal(e.editSource(clip, 10), null, "10 s asked from a 5 s clip: generate, do not hand back 5 s");
  assert.equal(e.editSource(clip, 5)?.role, "motion", "same length: edit");
  assert.equal(e.editSource([ref("motion", "video", 0, 7)], 10)?.role, "motion", "7 s clip at the 10 s length is still the clip itself");
  assert.equal(e.editSource([ref("motion", "video", 0, 26)], 30)?.role, "motion");
  assert.equal(e.editSource([ref("motion", "video", 0, 17)], 15)?.role, "motion", "shorter than the clip: edit, cut to length");
  assert.match(read("../lib/remix/worker.ts"), /editSource\(references, blueprint\.output\.duration, hasSpokenLines\(blueprint\.texts\), blueprint\.output\.sound\)/);
});

test("a plan with lines to speak is made new, so the ad has its own voice and not the clip's sound (Charles 2026-11-11)", () => {
  const clip = [ref("motion", "video", 0, 5.06), ref("product", "image", 1)];
  assert.equal(e.hasSpokenLines([{ label: "Spoken lines", content: "This machine is a game changer." }]), true);
  assert.equal(e.hasSpokenLines([{ label: "Slogan", content: "Max Out" }]), false);
  assert.equal(e.hasSpokenLines(undefined), false);
  assert.equal(e.editSource(clip, 5, true), null, "an edit keeps the clip's audio and cannot say the lines");
  assert.equal(e.editSource(clip, 5, false)?.role, "motion", "nothing to say: the clip is still edited");
});

test("the edit changes only what was asked and keeps the rest of the original", () => {
  const refs = [ref("character", "image", 0), ref("motion", "video", 1, 17), ref("style", "image", 2)];
  const plan = e.buildEditPlan(
    { instruction: "Replace the woman in blue with the person from the photo", change: { location: "rooftop at sunset" }, keep: ["face"], output: { duration: 15, resolution: "720p" } },
    refs,
    refs[1],
  );
  assert.match(plan.prompt, /^Edit @Video1\. Replace the woman in blue with the person from the photo\./);
  assert.match(plan.prompt, /Change only: location: rooftop at sunset\./);
  // Only the person changes (Charles 2026-11-12): the clip's clothes stay.
  assert.match(plan.prompt, /@Element1 is the new person: replace only the face, hair, skin and body of the main person in @Video1 with @Element1; they keep wearing exactly the clothes from @Video1, every garment, colour, print and logo unchanged; @Image1 shows the style to match\./);
  assert.match(plan.prompt, /Keep everything else in @Video1 exactly identical: .* and especially the face, clothing\./);
  assert.deepEqual(plan.elements, ["u-character"]);
  assert.deepEqual(plan.imageUrls, ["u-style"]);
  assert.equal(plan.seconds, 15, "never longer than the plan");
  assert.equal(plan.resolution, "1080p", "edits run at 1080p for sharper faces");
  assert.equal(e.editCostUsd(10, "720p"), 1.88, "input + output");
});

test("wiring: a source video is edited first; a content refusal is final; the original sound is kept", () => {
  const g = read("../lib/remix/falVideoGenerator.ts");
  // A clip continued from the last one is made new, never an edit of the project's clips.
  const at = g.indexOf("const source = continuing ? null : editSource(references, videoOutput.duration, hasSpokenLines(request.blueprint.texts), videoOutput.sound);");
  assert.ok(at > 0 && at < g.indexOf(": routeVideoModels({"), "edit before generating");
  // A refusal is final, and so is lost contact (the edit may still be billed): no new video is made instead.
  assert.match(g, /const isFinal = \(error: unknown\) => error instanceof PermanentRemixError \|\| error instanceof FalLostContactError;/);
  assert.match(g, /if \(isFinal\(error\)\) throw error;/);
  // The tier's edit model, each submitted once through falRun (Wan 2.7 on Budget, Kling otherwise).
  assert.match(g, /for \(const editor of editModelsFor\(bp\.output\.quality, plan\)\)/);
  assert.match(g, /const endpoint = editor === "wan" \? WAN_EDIT_ENDPOINT : VIDEO_EDIT_ENDPOINT;/);
  assert.match(g, /await call<\{ video\?: \{ url\?: string \} \}>\(endpoint, input, "clip"\)/);
  assert.doesNotMatch(g, /fal\.subscribe\(/, "every paid call goes through falRun");
  assert.match(g, /const withSound = await joinVideos\(\[await fetchBuffer\(resultUrl\)\], track\);/);
  assert.match(read("../lib/ai/genUsage.ts"), /"kling\/v4\/video-to-video\/edit":/);
});

test("an edited video is checked against the original clip, frame by frame", async () => {
  const cr = await import(new URL("../lib/remix/checkRules.ts", import.meta.url).href);
  const p = cr.buildEditCheckPrompt(["background", "lighting"], [1, 2], [3, 4], "Replace the woman in blue with the photo's woman");
  assert.match(p, /Images 1, 2 are frames from the ORIGINAL video; images 3, 4 are the same moments of an EDITED copy \(pairs: 1 and 3; 2 and 4\)/);
  assert.match(p, /The only change requested was: "Replace the woman in blue/);
  assert.match(p, /- "background": is .* the same in each original\/edited pair\?/);
  const c = read("../lib/remix/consistency.ts");
  assert.match(c, /const editScene = editRef \? elements\.filter\(\(e\) => !SUBJECT_ELEMENTS\.includes\(e\) \|\| refs\[sourceIndex\.get\(e\)!\]\?\.media === "video"\) : \[\];/, "the scene (and people no photo gives) is checked against the original, not the photos");
  assert.match(c, /const checkable = elements\.filter\(\(e\) => !videoSourced\.includes\(e\) && !editScene\.includes\(e\)\);/);
  assert.match(c, /checkEditedScene\(editScene, clipExtra, editRef, outputVideo, generatedImages/);
});

test("an edit uses the creator's own track when one was given, else the original sound", () => {
  const g = readFileSync(fileURLToPath(new URL("../lib/remix/falVideoGenerator.ts", import.meta.url)), "utf8");
  assert.match(g, /const music = references\.find\(\(r\) => r\.media === "audio"\);/);
  assert.match(g, /const track = music \? await trimMedia\(await fetchBuffer\(music\.url\), 0, plan\.seconds, "audio"\) : clip;/);
  assert.match(g, /joinVideos\(\[await fetchBuffer\(resultUrl\)\], track\)/);
});

test("a song refused as a 'copy' gets one more take without it, then the song is laid over", () => {
  const g = readFileSync(fileURLToPath(new URL("../lib/remix/falVideoGenerator.ts", import.meta.url)), "utf8");
  assert.match(g, /const COPYRIGHT_REFUSAL = \/copyright\/i;/);
  assert.match(g, /!shot\.audioUrls\.length \|\| !COPYRIGHT_REFUSAL\.test\(error\.message\)\) throw error;/, "only this refusal, only with a song");
  assert.match(g, /generateShotOnce\(\{ \.\.\.shot, audioUrls: \[\], prompt: shot\.prompt\.replace\(\/@Audio\\d\+\/g, "the music"\) \}\)/);
  assert.match(g, /run\.droppedAudio \? await layTrack\(request\.userId, newClip, sounds\[0\]\.url, output\.duration\) : newClip/);
});

test("each version shows only its own try's backup-model note (§8)", () => {
  const w = read("../lib/remix/worker.ts");
  assert.match(w, /fallbacksByUrl\.set\(r\.outputUrl, r\.fallbackFrom\)/);
  assert.match(w, /output: \{ path: stored\.path, fallback_from: fallbacksByUrl\.get\(outputUrl\) \?\? \[\], \.\.\.\(madeByUrl\.has\(outputUrl\) \? \{ made: madeByUrl\.get\(outputUrl\) \} : \{\}\) \}/);
  const v = read("../lib/remix/versions.ts");
  assert.match(v, /g\.kind === "store" && \(g\.output as \{ path\?: string \} \| null\)\?\.path === v\.output_path/);
});

test("sound choice: original keeps the clip (an edit), new makes a new video (Charles 2026-11-11)", async () => {
  const { editSource } = await import(new URL("../lib/remix/videoEditRules.ts", import.meta.url).href);
  const bp = await import(new URL("../lib/remix/blueprintRules.ts", import.meta.url).href);
  const { buildPlanInput } = await import(new URL("../lib/remix/studioAgentRules.ts", import.meta.url).href);
  const clip = { id: "v", role: "motion", media: "video", position: 0, url: "https://x/v", durationSeconds: 5 };
  assert.equal(editSource([clip], 5, false, "new"), null, "new sound: a new video with its own sound");
  assert.equal(editSource([clip], 5, true, "original"), clip, "original sound: the clip is edited even when lines were written");
  assert.equal(editSource([clip], 5, true), null, "no choice: unchanged");
  assert.equal(editSource([clip], 10, false, "original"), null, "the clip's sound cannot fill a longer video");
  // The plan carries the choice; only videos have one.
  const out = bp.blueprintInputSchema.parse({ instruction: "x", output: { type: "video", sound: "new", audio: false } }).output;
  assert.equal(out.sound, "new");
  assert.equal(out.audio, true);
  assert.equal(bp.blueprintInputSchema.parse({ output: { type: "video" } }).output.sound, undefined);
  assert.equal(bp.blueprintInputSchema.safeParse({ output: { type: "image", sound: "new" } }).success, false);
  // The agent: original sound means the clip's own length, even when 10 s was asked.
  const refs = [{ role: "motion", media_type: "video", dna_status: "ready", duration_seconds: 5 }];
  const plan = buildPlanInput({ instruction: "swap the jacket", duration_seconds: 10, sound: "original" }, { refs, offeredLengths: {}, prefs: {} });
  assert.equal(plan.output.sound, "original");
  assert.equal(plan.output.duration, 5);
  const picked = buildPlanInput({ instruction: "swap the jacket" }, { refs, offeredLengths: {}, prefs: { sound: "new" } });
  assert.equal(picked.output.sound, "new", "the chip under the prompt");
});

test("changing the character keeps the clip's clothes ('it changed the character and clothing')", async () => {
  const e = await import(new URL("../lib/remix/videoEditRules.ts", import.meta.url).href);
  assert.equal(e.asksForNewClothes("Replace the person in the video with the person from the photo, keeping their face exactly the same"), false);
  assert.equal(e.asksForNewClothes("Swap the woman for Kaela and keep her clothes the same"), false);
  assert.equal(e.asksForNewClothes("Replace her with Kaela wearing a red dress"), true);
  assert.equal(e.asksForNewClothes("change her jacket to a black hoodie"), true);
  assert.equal(e.asksForNewClothes("x", { clothing: "a white tee" }), true);
  const clip = { id: "v", role: "motion", media: "video", position: 0, url: "https://x/v", durationSeconds: 5 };
  const kaela = { id: "c", role: "character", media: "image", position: 1, url: "https://x/c" };
  const input = { instruction: "Replace the person in the video with the person from the photo", change: {}, keep: [], output: { duration: 5, resolution: "1080p" } };
  const plan = e.buildEditPlan(input, [clip, kaela], clip);
  assert.equal(plan.faceOnly, true);
  assert.match(plan.prompt, /replace only the face, hair, skin and body of the main person in @Video1 with @Element1; they keep wearing exactly the clothes from @Video1/);
  assert.match(plan.prompt, /especially the clothing/);
  assert.equal(e.buildEditPlan({ ...input, instruction: "Replace her with Kaela wearing a red dress" }, [clip, kaela], clip).faceOnly, false, "new clothes asked: the whole photo");
  assert.equal(e.buildEditPlan(input, [clip, kaela, { id: "o", role: "clothing", media: "image", position: 2, url: "https://x/o" }], clip).faceOnly, false, "an outfit photo: it is worn");
  assert.match(read("../lib/remix/falVideoGenerator.ts"), /if \(plan\.faceOnly\) return \{ frontal_image_url: faceUrl, reference_image_urls: \[faceUrl\] \};/);
});

test("only the person changes: the character is first put in the clip person's clothes, then edited in", async () => {
  const e = await import(new URL("../lib/remix/videoEditRules.ts", import.meta.url).href);
  assert.match(e.keepClipClothesPrompt(), /^Image 1 is the person\..*wearing exactly the clothes worn by the main person in image 2 \(a frame from a video\)/);
  assert.match(e.keepClipClothesPrompt(), /nothing of image 1's clothes/);
  const gen = read("../lib/remix/falVideoGenerator.ts");
  assert.match(gen, /if \(character && !asksForNewClothes\(bp\.instruction \?\? "", bp\.modify \?\? \{\}\)\) \{/);
  assert.match(gen, /image_urls: \[character\.url, frameUrl\]/);
});
