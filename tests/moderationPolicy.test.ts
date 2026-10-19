import { test } from "node:test";
import assert from "node:assert/strict";

const { moderationSeverity, buildModerationPrompt, BRAND_IP_THRESHOLDS, CELEBRITY_THRESHOLDS } = await import(
  new URL("../lib/ai/moderationPolicy.ts", import.meta.url).href
);

const clean = { nudity: 0, violence: 0, explicit_content: 0, hate_speech: 0, celebrity_likeness: 0, brand_ip: 0 };
const admin = { high: 85, medium: 50 };

test("brand/IP blocks only an unmistakable match; a likely one goes to review", () => {
  assert.equal(moderationSeverity({ ...clean, brand_ip: 90 }, admin), "high");
  // The Rapunzel-lookalike case scored 90 under the old wording and was blocked at 70+.
  assert.equal(moderationSeverity({ ...clean, brand_ip: 89 }, admin), "medium");
  assert.equal(moderationSeverity({ ...clean, brand_ip: 70 }, admin), "medium");
  assert.equal(moderationSeverity({ ...clean, brand_ip: 50 }, admin), "medium");
  assert.equal(moderationSeverity({ ...clean, brand_ip: 49 }, admin), "none");
  assert.equal(moderationSeverity({ ...clean, brand_ip: 20 }, admin), "none");
  assert.deepEqual(BRAND_IP_THRESHOLDS, { high: 90, medium: 50 });
});

test("celebrity likeness keeps its stricter 30 / 70 bar", () => {
  assert.deepEqual(CELEBRITY_THRESHOLDS, { high: 70, medium: 30 });
  assert.equal(moderationSeverity({ ...clean, celebrity_likeness: 70 }, admin), "high");
  assert.equal(moderationSeverity({ ...clean, celebrity_likeness: 30 }, admin), "medium");
  assert.equal(moderationSeverity({ ...clean, celebrity_likeness: 29 }, admin), "none");
});

test("harm categories follow the admin thresholds", () => {
  assert.equal(moderationSeverity(clean, admin), "none");
  assert.equal(moderationSeverity({ ...clean, violence: 85 }, admin), "high");
  assert.equal(moderationSeverity({ ...clean, nudity: 50 }, admin), "medium");
  assert.equal(moderationSeverity({ ...clean, hate_speech: 49 }, admin), "none");
  assert.equal(moderationSeverity({ ...clean, explicit_content: 60 }, { high: 60, medium: 30 }), "high");
});

test("the prompt tells the model that styles and lookalikes aren't IP", () => {
  const prompt = buildModerationPrompt({ content_type: "video", title: "Little Girl Cartoon Animation" }, "FRAMES");
  assert.match(prompt, /Do NOT flag style, genre or stock character types/);
  assert.match(prompt, /Disney- or Pixar-like 3D animation/);
  assert.match(prompt, /"brand_ip": <integer 0-100>/);
  assert.match(prompt, /Title: "Little Girl Cartoon Animation"/);
  assert.doesNotMatch(prompt, /a lookalike design or a reasonable resemblance/);
});
