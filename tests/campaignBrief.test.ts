import test from "node:test";
import assert from "node:assert/strict";

const { applyBriefEdits, buildBriefPrompt, briefIsComplete, cleanList, normalizeBrief } = await import(
  new URL("../lib/campaigns/brief.ts", import.meta.url).href
);
const { DEFAULT_RIGHTS, normalizePlan } = await import(new URL("../lib/campaigns/catalog.ts", import.meta.url).href);

const CONTEXT = {
  name: "Glow Serum launch",
  goal: "launch",
  product: "A vitamin C serum",
  notes: null,
  niches: ["skincare"],
  plan: normalizePlan([{ format: "instagram_reel", quantity: 2 }, { format: "instagram_photo", quantity: 1 }]),
  due_date: "2026-11-20",
  revisions_included: 2,
  rights: DEFAULT_RIGHTS,
  brand: { name: "Lumen", website: null, industry: "Beauty", description: null, audience: "Women 25-40", voice: "Warm" },
};

test("the prompt lists every piece by its exact title and keeps the budget out", () => {
  const prompt = buildBriefPrompt(CONTEXT);
  assert.match(prompt, /1\. Instagram Reel 1 \(video, 9:16/);
  assert.match(prompt, /2\. Instagram Reel 2/);
  assert.match(prompt, /3\. Instagram feed photo \(image, 4:5\)/);
  assert.doesNotMatch(prompt, /budget/i);
  assert.match(prompt, /Never invent prices/);
});

test("a model's brief is shaped to the campaign's own deliverables and facts", () => {
  const brief = normalizeBrief(
    {
      title: "Glow Up",
      summary: "  Show the morning routine.  ",
      key_messages: ["Brighter skin", "", "  Vegan  "],
      deliverables: [
        { title: "Instagram Reel 2", notes: "Before and after." },
        { title: "Instagram Reel 1", notes: "Unboxing." },
        { title: "Something else", notes: "Ignored" },
      ],
      timeline: "Whenever!",
      usage: "Do anything",
    },
    CONTEXT,
  );
  assert.equal(brief.title, "Glow Up");
  assert.equal(brief.summary, "Show the morning routine.");
  assert.deepEqual(brief.key_messages, ["Brighter skin", "Vegan"]);
  assert.deepEqual(
    brief.deliverables.map((piece: { title: string; notes: string }) => [piece.title, piece.notes]),
    [
      ["Instagram Reel 1", "Unboxing."],
      ["Instagram Reel 2", "Before and after."],
      ["Instagram feed photo", "Ignored"],
    ],
  );
  assert.equal(brief.timeline, "Final files due November 20, 2026. 2 rounds of changes included.");
  assert.equal(brief.usage, "Organic social · 12 months · Worldwide · Non-exclusive");
  assert.equal(briefIsComplete(brief), true);
});

test("garbage from a model still gives a usable skeleton", () => {
  const brief = normalizeBrief("not json", CONTEXT);
  assert.equal(brief.title, "Glow Serum launch");
  assert.equal(brief.deliverables.length, 3);
  assert.equal(briefIsComplete(brief), false);
});

test("brand edits change the creative fields only", () => {
  const brief = normalizeBrief({ summary: "Original" }, CONTEXT);
  const edited = applyBriefEdits(
    brief,
    {
      summary: "New summary",
      dos: "- Natural light\n- Real skin",
      deliverables: [{ title: "Instagram Reel 1", notes: "Close-ups" }, { title: "Made up", notes: "x" }],
      usage: "Everything forever",
      timeline: "Never",
    },
    CONTEXT,
  );
  assert.equal(edited.summary, "New summary");
  assert.deepEqual(edited.dos, ["Natural light", "Real skin"]);
  assert.equal(edited.deliverables[0].notes, "Close-ups");
  assert.equal(edited.deliverables.length, 3);
  assert.equal(edited.usage, brief.usage);
  assert.equal(edited.timeline, brief.timeline);
});

test("lists are trimmed, de-bulleted and capped", () => {
  assert.deepEqual(cleanList(["• one", "* two", "", 3]), ["one", "two"]);
  assert.equal(cleanList(Array.from({ length: 20 }, (_, i) => `item ${i}`)).length, 8);
});
