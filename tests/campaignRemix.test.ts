import test from "node:test";
import assert from "node:assert/strict";

const rules = await import(new URL("../lib/campaigns/remixRules.ts", import.meta.url).href);
const { formatFor } = await import(new URL("../lib/campaigns/catalog.ts", import.meta.url).href);
const { AUTO_SPEND_DEFAULT, MAX_MESSAGE_CHARS } = await import(new URL("../lib/remix/agentChatRules.ts", import.meta.url).href);
const { intakeSchema, INTAKE_MAX_ASSETS } = await import(new URL("../lib/remix/intakeRules.ts", import.meta.url).href);
const { agentChatSchema } = await import(new URL("../lib/remix/agentChatRules.ts", import.meta.url).href);

const {
  approvalDetail,
  isBorrowedAsset,
  jobProgress,
  planRemixProblem,
  productionOf,
  REMIX_MAX_ASSETS,
  REMIX_MAX_CLIP_SECONDS,
  remixFormatProblem,
  remixInstruction,
  remixPrefs,
  revisionInstruction,
  runStatusForOutcome,
  spendLimitFrom,
} = rules;

const deliverableFor = (key: string, title = "Piece") => {
  const format = formatFor(key);
  return {
    title,
    modality: format.modality,
    aspect: format.aspect,
    min_seconds: format.minSeconds,
    max_seconds: format.maxSeconds,
    notes: null as string | null,
  };
};

test("a campaign without the column is made by a creator", () => {
  assert.equal(productionOf({}), "creator");
  assert.equal(productionOf({ production: null }), "creator");
  assert.equal(productionOf({ production: "agent" }), "agent");
  assert.equal(productionOf({ production: "something else" }), "creator");
});

test("the agent makes photos and short video, not audio or long video", () => {
  assert.equal(remixFormatProblem(formatFor("instagram_reel")), null);
  assert.equal(remixFormatProblem(formatFor("product_photo")), null);
  assert.equal(remixFormatProblem(formatFor("widescreen_video")), null);
  assert.match(remixFormatProblem(formatFor("voiceover")), /audio/);
  // A YouTube video needs at least 30 seconds; the studio makes up to 15 until longer clips are priced.
  assert.equal(REMIX_MAX_CLIP_SECONDS, 15);
  assert.match(remixFormatProblem(formatFor("youtube_video")), /at least 30 seconds/);

  assert.equal(planRemixProblem([{ format: "instagram_reel", quantity: 2 }, { format: "square_photo", quantity: 1 }]), null);
  assert.match(planRemixProblem([{ format: "instagram_reel", quantity: 1 }, { format: "voiceover", quantity: 1 }]), /audio/);
});

test("type, shape and length follow the deliverable, in values the studio accepts", () => {
  assert.deepEqual(remixPrefs(deliverableFor("instagram_reel")), { type: "video", aspectRatio: "9:16" });
  // The studio has no 4:5 video, but has 4:5 images.
  assert.deepEqual(remixPrefs(deliverableFor("instagram_photo")), { type: "image", aspectRatio: "4:5" });
  assert.deepEqual(remixPrefs(deliverableFor("product_photo")), { type: "image" });
  // Widescreen needs 10 s at least: the shortest clip that's long enough.
  assert.deepEqual(remixPrefs(deliverableFor("widescreen_video")), { type: "video", aspectRatio: "16:9", duration: 10 });
  assert.equal(remixPrefs(deliverableFor("voiceover")), null);

  // What the campaign sends passes the studio's own checks.
  for (const key of ["instagram_reel", "instagram_photo", "widescreen_video", "square_video", "tiktok_video"]) {
    const prefs = remixPrefs(deliverableFor(key));
    const parsed = agentChatSchema.safeParse({ messages: [{ role: "user", content: "Make it." }], prefs });
    assert.ok(parsed.success, `${key}: ${JSON.stringify(prefs)}`);
  }
});

test("the request puts what to make first, and stays inside the studio's limit", () => {
  const deliverable = { ...deliverableFor("instagram_reel", "Instagram Reel 1"), notes: "Unboxing at the kitchen table." };
  const text = remixInstruction({
    campaignName: "Spring drop",
    brandName: "Brightwater",
    product: "A refillable glass water bottle.",
    brief: {
      summary: "Show how the bottle fits a busy morning.",
      key_messages: ["Keeps water cold for 24 hours", "  ", "Plastic-free"],
      mandatories: ["Show the logo on the lid"],
      donts: ["No competitor bottles"],
    },
    deliverable,
  });
  const lines = text.split("\n");
  assert.equal(lines[0], 'Make "Instagram Reel 1" for Brightwater\'s campaign "Spring drop": a 9:16 video, 5–15 seconds.');
  assert.match(text, /Keep the product, any people and any logo exactly as they are/);
  assert.match(text, /This piece: Unboxing at the kitchen table\./);
  assert.match(text, /Key messages: Keeps water cold for 24 hours; Plastic-free/);
  assert.match(text, /Avoid: No competitor bottles/);

  const long = "x".repeat(900);
  const huge = remixInstruction({
    campaignName: long,
    brandName: long,
    product: long,
    brief: { summary: long, key_messages: [long, long], mandatories: [long], donts: [long] },
    deliverable: { ...deliverable, notes: long },
  });
  assert.ok(huge.length <= MAX_MESSAGE_CHARS);
  assert.ok(huge.startsWith("Make "));
  // The studio takes it as is.
  assert.ok(intakeSchema.safeParse({ origin: "campaign", assetIds: [crypto.randomUUID()], instruction: huge }).success);

  const photo = remixInstruction({ campaignName: "C", brandName: null, product: null, brief: null, deliverable: deliverableFor("product_photo", "Product photo") });
  assert.equal(photo.split("\n")[0], 'Make "Product photo" for the campaign "C": a photo.');
});

test("a change request becomes a request on the selected result", () => {
  const text = revisionInstruction("Instagram Reel 1", "  Make the background warmer. ");
  assert.match(text, /^Changes asked for on "Instagram Reel 1": Make the background warmer\./);
  assert.match(text, /selected result/);
  assert.ok(revisionInstruction("T", "y".repeat(5000)).length <= MAX_MESSAGE_CHARS);
});

test("spend limits are the studio's own choices", () => {
  assert.equal(spendLimitFrom(500), 500);
  assert.equal(spendLimitFrom("100"), 100);
  assert.equal(spendLimitFrom(0), 0);
  assert.equal(spendLimitFrom(333), AUTO_SPEND_DEFAULT);
  assert.equal(spendLimitFrom(undefined), AUTO_SPEND_DEFAULT);
  assert.equal(spendLimitFrom(1_000_000), AUTO_SPEND_DEFAULT);
  assert.equal(REMIX_MAX_ASSETS, INTAKE_MAX_ASSETS);
});

test("borrowed work can't be a campaign source", () => {
  const me = "me";
  assert.equal(isBorrowedAsset({}, me), false);
  assert.equal(isBorrowedAsset({ origin_creator_id: me, root_creator_id: me }, me), false);
  assert.equal(isBorrowedAsset({ origin_creator_id: "them" }, me), true);
  assert.equal(isBorrowedAsset({ root_creator_id: "them" }, me), true);
  assert.equal(isBorrowedAsset({ upstream_royalty_required: true }, me), true);
});

test("the studio's answer and job status map to a run status", () => {
  assert.equal(runStatusForOutcome("started"), "working");
  assert.equal(runStatusForOutcome("needs_approval"), "needs_approval");
  assert.equal(runStatusForOutcome("no_action"), "needs_input");
  for (const status of ["queued", "running", "checking", "correcting", undefined]) assert.equal(jobProgress(status), "working");
  assert.equal(jobProgress("done"), "done");
  assert.equal(jobProgress("failed"), "failed");
  assert.equal(jobProgress("cancelled"), "failed");
});

test("a price above the limit says how much, and a refused start says why", () => {
  assert.match(approvalDetail([{ credits: 400 }], 250), /up to 400 credits, above the 250-credit limit/);
  assert.match(approvalDetail([{ credits: 120, auto: { note: "Not enough credits." } }], 250), /^It didn't start: Not enough credits\./);
  assert.match(approvalDetail([], 250), /waiting for your approval/);
});
