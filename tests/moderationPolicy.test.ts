import { test } from "node:test";
import assert from "node:assert/strict";

const {
  BRAND_IP_THRESHOLDS,
  buildModerationPrompt,
  CELEBRITY_THRESHOLDS,
  isBrandViolation,
  moderationSeverity,
  normalizeBrandEvidence,
  SCAN_FAILED_VERDICT,
} = await import(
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

const monster = { brand: "Monster Energy", signals: ["logo", "product", "spoken_name"] };

test("a real brand that is both seen and named is rejected, even on a middling score", () => {
  // The Monster Energy video: logo on screen, name in the audio, held for review at under 90.
  const scores = { ...clean, brand_ip: 75 };
  assert.equal(isBrandViolation(scores, monster), true);
  assert.equal(moderationSeverity(scores, admin, monster), "high");
  for (const named of ["spoken_name", "written_name", "slogan"]) {
    assert.equal(isBrandViolation(scores, { brand: "Monster Energy", signals: ["logo", named] }), true);
  }
  assert.equal(isBrandViolation(scores, { brand: "Monster Energy", signals: ["product", "spoken_name"] }), true);
});

test("an unmistakable score rejects on its own", () => {
  assert.equal(isBrandViolation({ ...clean, brand_ip: 90 }), true);
  assert.equal(isBrandViolation({ ...clean, brand_ip: 89 }), false);
});

test("one kind of sign waits for an admin instead of being rejected", () => {
  const scores = { ...clean, brand_ip: 75 };
  // A can in someone's hand: seen twice over, but never named.
  assert.equal(isBrandViolation(scores, { brand: "Coca-Cola", signals: ["logo", "product"] }), false);
  // Mentioned, never shown.
  assert.equal(isBrandViolation(scores, { brand: "Nike", signals: ["spoken_name", "written_name"] }), false);
  assert.equal(moderationSeverity(scores, admin, { brand: "Coca-Cola", signals: ["logo", "product"] }), "medium");
});

test("lookalikes and stray evidence can't reject anything", () => {
  // The original-character case: likely, but no real brand to point to.
  assert.equal(isBrandViolation({ ...clean, brand_ip: 75 }, { brand: "", signals: [] }), false);
  assert.equal(isBrandViolation({ ...clean, brand_ip: 75 }, { brand: "", signals: ["logo", "spoken_name"] }), false);
  // Scored clean: the list alone doesn't count.
  assert.equal(isBrandViolation({ ...clean, brand_ip: 49 }, monster), false);
  assert.equal(moderationSeverity({ ...clean, brand_ip: 49 }, admin, monster), "none");
});

test("other categories never reject on their own", () => {
  assert.equal(isBrandViolation({ ...clean, violence: 100, celebrity_likeness: 100 }, monster), false);
});

test("whatever the model sends as evidence is checked", () => {
  assert.deepEqual(normalizeBrandEvidence(null), { brand: "", signals: [] });
  assert.deepEqual(normalizeBrandEvidence("Monster"), { brand: "", signals: [] });
  assert.deepEqual(normalizeBrandEvidence({ brand: 7, signals: "logo" }), { brand: "", signals: [] });
  assert.deepEqual(
    normalizeBrandEvidence({ brand: "  Monster Energy  ", signals: ["logo", "logo", "vibes", 3, "spoken_name"] }),
    { brand: "Monster Energy", signals: ["logo", "spoken_name"] },
  );
});

test("a scan that can't run goes to an admin instead of going live", () => {
  assert.equal(SCAN_FAILED_VERDICT.is_safe, false);
  assert.equal(SCAN_FAILED_VERDICT.rejected, false);
  assert.equal(SCAN_FAILED_VERDICT.severity, "medium");
});

test("the prompt asks for brand evidence and keeps background brands out of it", () => {
  const prompt = buildModerationPrompt({ content_type: "video", title: "Energy", description: null }, "Frames.");
  assert.match(prompt, /"brand_evidence"/);
  assert.match(prompt, /"spoken_name"/);
  assert.match(prompt, /not a passing detail in the background/);
  assert.match(prompt, /Leave brand_evidence empty for characters, styles and lookalikes/);
});
