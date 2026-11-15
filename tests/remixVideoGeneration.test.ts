import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const { buildRemixPrompt, referenceLabel } = await import(new URL("../lib/remix/promptBuilder.ts", import.meta.url).href);
const bp = await import(new URL("../lib/remix/blueprintRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

const face = { role: "character", position: 0, media: "image", dna: { subject: "woman", identity: { face: "oval" } } };
const product = { role: "product", position: 1, media: "image", dna: { subject: "bottle" } };
const dance = { role: "motion", position: 2, media: "video", dna: null };

test("video model labels are numbered per kind; image model labels are unchanged", () => {
  const refs = [face, dance, product];
  assert.equal(referenceLabel(refs, 0, "video"), "@Image1");
  assert.equal(referenceLabel(refs, 1, "video"), "@Video1");
  assert.equal(referenceLabel(refs, 2, "video"), "@Image2");
  assert.equal(referenceLabel(refs, 2, "image"), "image 3");
});

test("a video prompt uses @ labels and follows the motion reference", () => {
  const built = bp.buildBlueprint(
    bp.blueprintInputSchema.parse({ keep: ["face", "product"], change: { location: "rooftop" }, output: { type: "video" } }),
    [
      { id: "a", ...face, media_type: "image", dna_status: "ready" },
      { id: "b", ...product, media_type: "image", dna_status: "ready" },
      { id: "c", ...dance, media_type: "video", dna_status: "pending", duration_seconds: 6 },
    ],
  );
  assert.equal(built.ok, true);
  const p = buildRemixPrompt(built.blueprint, [face, product, dance], { strengthen: ["face"] }, "video");
  assert.match(p, /^Create one video using the references\./);
  assert.match(p, /- @Image1 \(character\): woman/);
  assert.match(p, /- @Video1 \(motion\)/);
  assert.match(p, /the face and facial features of the person from @Image1/);
  assert.match(p, /the product's exact shape.* from @Image2/);
  assert.match(p, /Follow the movement, pacing and camera motion of @Video1\./);
  assert.match(p, /\(@Image1\)\. Match these exactly\./);
  assert.doesNotMatch(p, /image \d/);
});

test("the video generator sends images and videos separately with the chosen settings", () => {
  const src = read("../lib/remix/falVideoGenerator.ts");
  assert.match(src, /refs\("image_urls", shot\.imageUrls\)/);
  assert.match(src, /refs\("video_urls", shot\.videoUrls\)/);
  assert.match(src, /duration: String\(shot\.seconds\)/);
  // One shot = the whole short video; each reference video cut to its length first (referenceVideoPricing.ts).
  assert.match(src, /imageUrls: images\.map\(\(r\) => r\.url\), videoUrls: await fittedVideoUrls\(videos, output\.duration\)/, "one shot = the whole short video");
  assert.match(src, /generate_audio: output\.audio/);
  assert.match(src, /if \(!route\.ok\) throw new PermanentRemixError\(route\.reason\)/);
});

test("the worker picks the generator and storage kind from the output type", () => {
  const worker = read("../lib/remix/worker.ts");
  assert.match(worker, /const generator = getGenerator\(outputKind\);/);
  assert.match(worker, /storeRemixOutput\(job\.owner_id, outputUrl, outputKind\)/);
  assert.match(worker, /media_type: outputKind,/);
  assert.match(worker, /media: r\.media_type,/);
});

test("a longer or talking video is built new from the clip, not a copy of it (Charles 2026-11-11)", async () => {
  const { buildRemixPrompt } = await import(new URL("../lib/remix/promptBuilder.ts", import.meta.url).href);
  const refs = [
    { role: "product", position: 0, media: "image", dna: null },
    { role: "motion", position: 1, media: "video", durationSeconds: 5, dna: null },
  ];
  const plan = (duration: number, texts: unknown[] = []) => ({
    instruction: "an ad", keep: [], modify: {}, add: [], remove: [], create: [], preserve: [], texts, sources: [], limitations: [],
    output: { type: "video", aspectRatio: "9:16", resolution: "720p", duration, audio: true, fps: 24 },
  });
  const same = buildRemixPrompt(plan(5) as never, refs as never, null, "video");
  assert.match(same, /Follow the movement, pacing and camera motion of @Video1\./);
  for (const built of [plan(10), plan(5, [{ label: "Spoken lines", content: "Try it today." }])]) {
    const p = buildRemixPrompt(built as never, refs as never, null, "video");
    assert.match(p, /new video built from the references, not a copy of @Video1/);
    assert.doesNotMatch(p, /Follow the movement, pacing and camera motion/);
  }
});

test("an outfit photo gives only the garments; the main character wears them (Charles 2026-11-12)", async () => {
  const src = (f: string) => readFileSync(fileURLToPath(new URL(`../lib/remix/${f}`, import.meta.url)), "utf8");
  assert.match(src("promptBuilder.ts"), /Outfit: take only the garments from \$\{outfits\}/);
  assert.match(src("promptBuilder.ts"), /Ignore any person, model or mannequin shown wearing the outfit: they never appear\./);
  assert.match(src("studioAgentRules.ts"), /Never cast the person, model or mannequin shown in an outfit photo/);
  const { buildEditPlan } = await import(new URL("../lib/remix/videoEditRules.ts", import.meta.url).href);
  const ref = (role: string, media: string, position: number) => ({ id: role + position, role, media, position, url: `https://x/${role}${position}`, durationSeconds: media === "video" ? 5 : null });
  const video = ref("motion", "video", 0);
  const plan = buildEditPlan({ instruction: "put her in this outfit", change: {}, keep: [], output: { duration: 5, resolution: "720p" } }, [video, ref("clothing", "image", 1)], video);
  assert.match(plan.prompt, /@Element1 is the outfit: put only its garments on the person already in @Video1, keeping that person's own face, hair and body, and ignore anyone shown wearing it in the photo/);
  // With a character too: the character replaces the clip's person and wears the outfit (live test 2026-11-12).
  const cast = buildEditPlan({ instruction: "my character in this outfit", change: {}, keep: [], output: { duration: 5, resolution: "720p" } }, [video, ref("character", "image", 1), ref("clothing", "image", 2)], video);
  assert.match(cast.prompt, /@Element1 is the character: replace the main person in @Video1 with @Element1 \(the same face, hair and skin as @Element1\); @Element2 is the outfit: put only its garments on @Element1, who keeps the face, hair and body of @Element1/);
  // The working way: one picture of the character wearing the outfit goes in as a single element.
  const { dressSource, dressPrompt } = await import(new URL("../lib/remix/videoEditRules.ts", import.meta.url).href);
  const pair = dressSource([video, ref("character", "image", 1), ref("clothing", "image", 2)]);
  assert.equal(pair.character.role, "character");
  assert.equal(pair.outfits.length, 1);
  assert.equal(dressSource([video, ref("clothing", "image", 1)]), null, "no character: the clip's person wears it");
  assert.match(dressPrompt(1), /ignore any person, model or mannequin shown wearing them/);
  const one = buildEditPlan({ instruction: "my character in this outfit", change: {}, keep: [], output: { duration: 5, resolution: "720p" } }, [video, ref("character", "image", 1)], video, true);
  assert.match(one.prompt, /replace the main person in @Video1 with @Element1 \(the same face, hair and skin as @Element1\), wearing exactly the clothes @Element1 wears in the photo/);
  assert.match(src("falVideoGenerator.ts"), /dressSource\(references\)/);
});
