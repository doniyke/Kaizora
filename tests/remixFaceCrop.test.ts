// Face close-ups: the edit model gets the face up close (better likeness), and
// the check compares faces at the same scale. Edits are retried only for the
// people/products put in, never for scene drift the model repeats.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const rules = await import(new URL("../lib/remix/faceCropRules.ts", import.meta.url).href);
const edit = await import(new URL("../lib/remix/videoEditRules.ts", import.meta.url).href);
const checks = await import(new URL("../lib/remix/checkRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("the AI's face box is read only when it is a real box", () => {
  assert.deepEqual(rules.parseFaceBox('{"box_2d":[100,200,300,400]}'), { ymin: 100, xmin: 200, ymax: 300, xmax: 400 });
  assert.deepEqual(rules.parseFaceBox('```json\n[{"box_2d":[0,0,50,1200]}]\n```'), { ymin: 0, xmin: 0, ymax: 50, xmax: 1000 }, "fenced, listed, clamped");
  assert.equal(rules.parseFaceBox('{"box_2d":null}'), null);
  assert.equal(rules.parseFaceBox('{"box_2d":[1,2,3]}'), null);
  assert.equal(rules.parseFaceBox('{"box_2d":[100,100,103,103]}'), null, "too small to be a face");
  assert.equal(rules.parseFaceBox("not json"), null);
});

test("the crop is a square around the head, with room for hair, inside the picture", () => {
  const r = rules.faceCropRect({ ymin: 200, xmin: 400, ymax: 300, xmax: 600 }, 720, 1280);
  assert.equal(r.width, r.height);
  assert.ok(r.left >= 0 && r.top >= 0 && r.left + r.width <= 720 && r.top + r.height <= 1280);
  const faceTop = 0.2 * 1280;
  assert.ok(r.top < faceTop, "hair above the face is included");
  const edge = rules.faceCropRect({ ymin: 0, xmin: 900, ymax: 300, xmax: 1000 }, 720, 1280);
  assert.ok(edge.left + edge.width <= 720 && edge.top === 0, "kept inside at the edges");
  assert.equal(rules.faceCropRect({ ymin: 0, xmin: 0, ymax: 10, xmax: 10 }, 200, 200), null, "a few pixels is no close-up");
});

test("a person photo goes to the edit model as a face close-up plus the whole photo", () => {
  const refs = [
    { role: "motion", media: "video", position: 0, url: "v", durationSeconds: 10 },
    { role: "character", media: "image", position: 1, url: "p" },
    { role: "product", media: "image", position: 2, url: "b" },
  ];
  const plan = edit.buildEditPlan({ instruction: "swap", change: {}, keep: [], output: { duration: 10, resolution: "720p" } }, refs, refs[0]);
  assert.deepEqual(plan.people, ["p"], "only people get a face close-up");
  const g = read("../lib/remix/falVideoGenerator.ts");
  assert.match(g, /reference_image_urls: faceOf\.has\(url\) \? \[url, faceOf\.get\(url\)!, faceUrl\] : \[url, faceUrl\] \};/);
  assert.match(g, /if \(!face\) return \{ frontal_image_url: url, reference_image_urls: \[url\] \};/, "no face found: the photo as before");
});

test("the check compares faces at the same scale", () => {
  const p = checks.buildVisualCheckPrompt([{ element: "face", referenceImage: 1 }], [2, 3], { faces: { reference: 4, generated: [5, 6] } });
  assert.match(p, /images 5, 6 are close-ups of the face cut from the generated result, and image 4 is a close-up of the reference face/);
  assert.match(p, /Do not lower a score for detail lost to distance/);
  assert.doesNotMatch(checks.buildVisualCheckPrompt([{ element: "face", referenceImage: 1 }], 2), /close-ups/, "no crops, no line");
  const c = read("../lib/remix/consistency.ts");
  assert.match(c, /const faceRef = checkable\.find\(\(e\) => FACE_ELEMENTS\.includes\(e\)\);/);
  assert.match(read("../lib/remix/faceCrop.ts"), /const FACE_BOX_MODEL = AI_MODELS\.lite;/, "the small model finds the box");
});

test("an edit is retried only for the people and products put in", () => {
  assert.deepEqual(edit.editRetryElements(["face", "background", "lighting", "clothing", "style"]), ["face", "clothing"]);
  assert.deepEqual(edit.editRetryElements(["background", "lighting"]), [], "scene drift alone: no retry");
  assert.match(read("../lib/remix/worker.ts"), /planCorrection\(editing \? editRetryElements\(weak\) : weak,/);
});
