import test from "node:test";
import assert from "node:assert/strict";

const { applyBriefEdits, briefChanges, briefIsComplete, briefLesson, buildBriefPrompt, cleanList, normalizeBrief, REDRAFT_NOTE_MAX } = await import(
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

const draftBrief = () =>
  normalizeBrief(
    {
      title: "Glow Up",
      summary: "Show the morning routine.",
      key_messages: ["Brighter skin", "Vegan"],
      dos: ["Film in daylight"],
      donts: ["No filters"],
      deliverables: [{ title: "Instagram Reel 1", notes: "Unboxing." }],
    },
    CONTEXT,
  );

test("a draft approved as written teaches that it worked", () => {
  const { outcome, lesson } = briefLesson("Glow launch", draftBrief(), draftBrief(), null);
  assert.equal(outcome, "approved");
  assert.match(lesson, /approved your draft as written/);
  assert.match(lesson, /"Show the morning routine\."/);
});

test("a brand's edits become a before-and-after lesson", () => {
  const draft = draftBrief();
  const final = applyBriefEdits(
    draft,
    {
      summary: "One serum, one morning.",
      key_messages: ["Brighter skin", "Made in Lagos"],
      donts: [],
      deliverables: [{ title: "Instagram Reel 1", notes: "Start on the bottle." }],
    },
    CONTEXT,
  );
  const { outcome, lesson } = briefLesson("Glow launch", draft, final, null);
  assert.equal(outcome, "edited");
  assert.match(lesson, /Summary: you wrote "Show the morning routine\." and the brand changed it to "One serum, one morning\."/);
  assert.match(lesson, /Key messages: the brand added "Made in Lagos"; the brand removed "Vegan"/);
  assert.match(lesson, /Don'ts: the brand removed "No filters"/);
  assert.match(lesson, /Notes for Instagram Reel 1: you wrote "Unboxing\."/);
  assert.doesNotMatch(lesson, /Do's/);
});

test("spacing, capitals and the facts code fills in aren't lessons", () => {
  const draft = draftBrief();
  const final = {
    ...draft,
    summary: "  show the morning ROUTINE.  ",
    timeline: "Final files due next year.",
    usage: "Everywhere",
    disclosure: "None",
  };
  assert.deepEqual(briefChanges(draft, final), []);
});

test("a deliverable added or dropped from the plan isn't a comment on the writing", () => {
  const draft = draftBrief();
  const final = {
    ...draft,
    deliverables: [
      ...draft.deliverables.filter((piece: { title: string }) => piece.title !== "Instagram Reel 1"),
      { title: "TikTok video", format: "tiktok_video", notes: "" },
    ],
  };
  assert.deepEqual(briefChanges(draft, final), []);
});

test("a thrown-out draft is remembered, with anything changed before it went", () => {
  const draft = draftBrief();
  const { outcome, lesson } = briefLesson("Glow launch", draft, { ...draft, title: "Morning Glow" }, { note: null });
  assert.equal(outcome, "rejected");
  assert.match(lesson, /threw out your draft/);
  assert.match(lesson, /Title: you wrote "Glow Up"/);
});

test("a lesson stays a known size however much the brand changed", () => {
  const draft = draftBrief();
  const long = "word ".repeat(100).trim();
  const final = {
    ...draft,
    title: long,
    summary: long,
    objective: long,
    audience: long,
    key_messages: [long],
    dos: [long],
    donts: [long],
  };
  const { lesson } = briefLesson("Glow launch", draft, final, null);
  assert.match(lesson, /And 2 more changes\./);
  assert.ok(lesson.length < 4000, `lesson is ${lesson.length} characters`);
  assert.ok(!lesson.includes(long));
});

test("the prompt adds no lessons section until there are lessons", () => {
  assert.doesNotMatch(buildBriefPrompt(CONTEXT), /EARLIER DRAFTS/);
  assert.doesNotMatch(buildBriefPrompt(CONTEXT, []), /EARLIER DRAFTS/);
});

test("lessons reach the prompt as style only, with the limits after them", () => {
  const prompt = buildBriefPrompt(CONTEXT, ["Newest lesson", "Older lesson"]);
  assert.match(prompt, /1\. Newest lesson\n2\. Older lesson/);
  assert.match(prompt, /never carry a product, offer, price, date, link or claim from them/);
  assert.ok(prompt.indexOf("Older lesson") < prompt.indexOf("RULES"));
  assert.ok(prompt.indexOf("RULES") < prompt.indexOf("Never invent prices"));
});

test("a thrown-out draft keeps the brand's reason, whole, for later briefs", () => {
  const note = "Too salesy. ".repeat(40).trim().slice(0, REDRAFT_NOTE_MAX);
  const { outcome, lesson } = briefLesson("Glow launch", draftBrief(), draftBrief(), { note });
  assert.equal(outcome, "rejected");
  assert.ok(lesson.includes(`It said: "${note}"`));
  assert.ok(lesson.length < 4000);
});

test("a redraft shows the agent the note and its own draft, ahead of the limits", () => {
  const draft = draftBrief();
  const prompt = buildBriefPrompt(CONTEXT, ["A lesson"], { note: "Shorter summary, and mention the code GLOW20", draft });
  assert.match(prompt, /"Shorter summary, and mention the code GLOW20"/);
  assert.match(prompt, /keep what it didn't object to/);
  assert.match(prompt, /"summary":"Show the morning routine\."/);
  assert.match(prompt, /"title":"Instagram Reel 1","notes":"Unboxing\."/);
  assert.ok(prompt.indexOf("A lesson") < prompt.indexOf("REDRAFT"));
  assert.ok(prompt.indexOf("REDRAFT") < prompt.indexOf("RULES"));
});

test("the facts code fills in stay out of a redraft, so the model can't echo them", () => {
  const draft = { ...draftBrief(), timeline: "Sentinel timeline", usage: "Sentinel usage", disclosure: "Sentinel disclosure" };
  const prompt = buildBriefPrompt(CONTEXT, [], { note: "Warmer", draft });
  assert.doesNotMatch(prompt, /Sentinel/);
});

test("a redraft without a reason adds no redraft section", () => {
  assert.doesNotMatch(buildBriefPrompt(CONTEXT, ["A lesson"], null), /REDRAFT/);
});
