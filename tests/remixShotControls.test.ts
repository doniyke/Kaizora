// Named shot controls write precise film language into the plan's camera and lighting changes.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const shots = await import(new URL("../lib/remix/shotPresets.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("every list has unique ids, a label and film-language text", () => {
  for (const list of [shots.CAMERA_MOVES, shots.SHOT_SIZES, shots.CAMERA_ANGLES, shots.LENSES, shots.LIGHTING_STYLES]) {
    assert.equal(new Set(list.map((o: { id: string }) => o.id)).size, list.length);
    for (const o of list) assert.ok(o.label && o.text.length > 3, o.id);
  }
  // The moves fal's Seedance guide says the model follows cleanly are all offered.
  const moves = shots.CAMERA_MOVES.map((o: { text: string }) => o.text).join(" | ");
  for (const word of ["dolly", "pan", "tilt", "crane", "push-in", "arc", "tracking", "handheld", "locked-off", "aerial"]) {
    assert.match(moves, new RegExp(word), word);
  }
});

test("picks compose into one camera change; a video move never reaches an image plan", () => {
  const choice = { move: "push_in", size: "medium_close", angle: "low", lens: "35" };
  assert.equal(shots.composeCamera(choice, "video"), "slow push-in toward the subject, medium close-up, low angle looking up, 35mm lens");
  assert.equal(shots.composeCamera(choice, "image"), "medium close-up, low angle looking up, 35mm lens");
  assert.equal(shots.composeCamera({}, "video"), "", "nothing picked → the change is cleared");
  assert.equal(shots.composeCamera({ size: "unknown" }, "image"), "");
});

test("the longest combination still fits the plan's 300-character change field", () => {
  const longest = (list: Array<{ id: string; text: string }>) => list.reduce((a, b) => (b.text.length > a.text.length ? b : a)).id;
  const text = shots.composeCamera(
    { move: longest(shots.CAMERA_MOVES), size: longest(shots.SHOT_SIZES), angle: longest(shots.CAMERA_ANGLES), lens: longest(shots.LENSES) },
    "video",
  );
  assert.ok(text.length <= 300, String(text.length));
  assert.ok(shots.LIGHTING_STYLES.every((o: { text: string }) => o.text.length <= 300));
  assert.equal(shots.lightingText("rembrandt"), "Rembrandt key light from camera left, moody shadows");
  assert.equal(shots.lightingText(""), "");
});

test("the studio offers the controls for images and video, not for music", () => {
  const panel = read("../app/remix/studio/[projectId]/IntentPanel.tsx");
  assert.match(panel, /\{!isAudioOut && \(/);
  assert.match(panel, /<ShotControls[\s\S]*target=\{input\.output\.type === "video" \? "video" : "image"\}/);
  const controls = read("../app/remix/studio/[projectId]/ShotControls.tsx");
  assert.match(controls, /\{target === "video" && menu\("Camera move"/, "camera moves only for video");
  assert.match(controls, /onChange\("camera", composeCamera\(next, target\)\)/);
  assert.match(controls, /onChange\("lighting", lightingText\(id\)\)/);
});
