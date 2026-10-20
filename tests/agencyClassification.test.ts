import test from "node:test";
import assert from "node:assert/strict";

const { buildClassificationPrompt, normalizeClassification, extractJsonObject, groundedName, USAGE_RIGHTS_FLAGS } =
  await import(new URL("../lib/agency/classification.ts", import.meta.url).href);

test("the prompt carries the file, folder and every rights flag key", () => {
  const prompt = buildClassificationPrompt({
    fileName: "hero.jpg",
    folderPath: "Client A/Summer",
    modality: "image",
    facts: { width: 4000, height: 3000 },
  });
  assert.match(prompt, /hero\.jpg/);
  assert.match(prompt, /Client A\/Summer/);
  for (const flag of Object.keys(USAGE_RIGHTS_FLAGS)) {
    assert.ok(prompt.includes(`"${flag}"`), `missing ${flag}`);
  }
});

test("model output is cleaned into something filterable", () => {
  const result = normalizeClassification(
    {
      title: "  Summer   sneaker hero  ",
      description: "A lifestyle shot.",
      content_type: "Lifestyle Photo",
      style_tags: ["Warm Tones", "warm tones", "", 7, "x".repeat(60), "minimal"],
      subject_tags: ["sneakers", "beach"],
      usage_rights_flags: ["identifiable_person", "made_up_flag", "THIRD_PARTY_LOGO", "identifiable_person"],
      language: "null",
      quality_notes: null,
      confidence: 140,
    },
    "Fallback",
  );

  assert.equal(result.title, "Summer sneaker hero");
  assert.equal(result.contentType, "lifestyle photo");
  assert.deepEqual(result.styleTags, ["warm tones", "minimal"]);
  assert.deepEqual(result.usageRightsFlags, ["identifiable_person", "third_party_logo"]);
  assert.equal(result.language, null);
  assert.equal(result.qualityNotes, null);
  assert.equal(result.confidence, 100);
});

test("missing fields fall back instead of failing", () => {
  const result = normalizeClassification({}, "Hero shot");
  assert.equal(result.title, "Hero shot");
  assert.equal(result.contentType, "unclassified");
  assert.deepEqual(result.usageRightsFlags, []);
  assert.equal(result.confidence, null);
  assert.equal(normalizeClassification("not an object", "x"), null);
  assert.equal(normalizeClassification([1, 2], "x"), null);
});

test("JSON is pulled out of fenced or chatty replies", () => {
  assert.deepEqual(extractJsonObject('{"a":1}'), { a: 1 });
  assert.deepEqual(extractJsonObject('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(extractJsonObject('Here you go: {"a": {"b": 2}} done'), { a: { b: 2 } });
  assert.equal(extractJsonObject("no json here"), null);
});

test("client and campaign come through cleaned, and null when absent", () => {
  const result = normalizeClassification({ client: "  Acme   Corp ", campaign: "null" }, "x");
  assert.equal(result.client, "Acme Corp");
  assert.equal(result.campaign, null);
  assert.equal(normalizeClassification({}, "x").client, null);
});

test("groundedName keeps only names that are in the folder or file name", () => {
  assert.equal(groundedName("Acme Corp", "Clients/acme_corp/Summer-Launch", "hero.mp4"), "Acme Corp");
  assert.equal(groundedName("Summer Launch", "Clients/acme_corp/Summer-Launch", "hero.mp4"), "Summer Launch");
  assert.equal(groundedName("Nike", "Clients/acme_corp", "hero.mp4"), null, "seen in the picture, not in the names");
  assert.equal(groundedName("Café Lumière", "Café-Lumière/Spring", "a.jpg"), "Café Lumière");
  assert.equal(groundedName("A", "A/B", "a.jpg"), null, "too short to trust");
  assert.equal(groundedName(null, "Acme", "a.jpg"), null);
});
