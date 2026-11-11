import test from "node:test";
import assert from "node:assert/strict";

const { agentChangeRequest, blockingChecks, checkDelivery } = await import(
  new URL("../lib/campaigns/checks.ts", import.meta.url).href
);
const { formatFor } = await import(new URL("../lib/campaigns/catalog.ts", import.meta.url).href);

const REEL = formatFor("instagram_reel");
const SHORT = formatFor("youtube_short");
const PHOTO = formatFor("instagram_photo");
const OK_FACTS = { fetched: true, parsed: true, tailDecodes: true, hasAudioStream: true, hasVideoStream: true };

function video(overrides: Record<string, unknown> = {}) {
  return {
    modality: "video",
    width: 1080,
    height: 1920,
    durationSeconds: 30,
    facts: OK_FACTS,
    loudness: { integrated: -14, truePeak: -1.5 },
    ...overrides,
  };
}

test("a clean vertical Reel passes", () => {
  assert.deepEqual(checkDelivery(REEL, video()), []);
});

test("a widescreen video for a Reel is sent back", () => {
  const checks = checkDelivery(REEL, video({ width: 1920, height: 1080 }));
  assert.equal(checks.length, 1);
  assert.equal(checks[0].issue, "wrong_aspect");
  assert.equal(checks[0].blocking, true);
  assert.match(checks[0].detail, /vertical 9:16.*widescreen 16:9/);
});

test("an unreadable file stops the checks there", () => {
  const checks = checkDelivery(REEL, video({ facts: { fetched: true, parsed: false } }));
  assert.deepEqual(checks.map((check: { issue: string }) => check.issue), ["unreadable"]);
});

test("a photo submitted for a video deliverable is the wrong media", () => {
  const checks = checkDelivery(REEL, video({ modality: "image", durationSeconds: null }));
  assert.deepEqual(checks.map((check: { issue: string }) => check.issue), ["wrong_media"]);
});

test("a video that stops early is blocking", () => {
  const checks = checkDelivery(REEL, video({ facts: { ...OK_FACTS, tailDecodes: false } }));
  assert.equal(blockingChecks(checks)[0].issue, "truncated");
});

test("too long for a Short is blocking; long for the plan is a note", () => {
  assert.equal(checkDelivery(SHORT, video({ durationSeconds: 200 }))[0].blocking, true);
  const long = checkDelivery(REEL, video({ durationSeconds: 120 }));
  assert.equal(long[0].issue, "too_long");
  assert.equal(long[0].blocking, false);
});

test("soft, silent and loud files get notes, not blocks", () => {
  const checks = checkDelivery(
    REEL,
    video({ width: 720, height: 1280, facts: { ...OK_FACTS, hasAudioStream: false }, loudness: { integrated: -7, truePeak: 0.2 } }),
  );
  assert.deepEqual(checks.map((check: { issue: string }) => check.issue), ["low_resolution", "no_sound", "loudness"]);
  assert.equal(blockingChecks(checks).length, 0);
});

test("a 4:5 feed photo passes; a square one doesn't", () => {
  const photo = { modality: "image", width: 1080, height: 1350, durationSeconds: null, facts: OK_FACTS, loudness: null };
  assert.deepEqual(checkDelivery(PHOTO, photo), []);
  assert.equal(checkDelivery(PHOTO, { ...photo, height: 1080 })[0].issue, "wrong_aspect");
});

test("the agent's note lists only what has to change", () => {
  const checks = checkDelivery(REEL, video({ width: 1920, height: 1080, durationSeconds: 120 }));
  const note = agentChangeRequest(checks);
  assert.match(note, /Before the brand reviews this/);
  assert.match(note, /vertical 9:16/);
  assert.doesNotMatch(note, /120 s/);
  assert.equal(agentChangeRequest([]), "");
});
