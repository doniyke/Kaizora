// The Kaizora Agent does the work: it plans from the files, spends by itself
// only within the creator's limit (above it, a card with the exact price),
// and reports back when its generation ends.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const rules = await import(new URL("../lib/remix/studioAgentRules.ts", import.meta.url).href);
const chatRules = await import(new URL("../lib/remix/agentChatRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const ref = (role: string, media = "image", extra: object = {}) => ({ role, media_type: media, dna_status: "ready", dna: { identity: { face: "oval" } }, ...extra });
const ctx = (refs: object[], extra: object = {}) => ({ refs, mainShape: null, offeredLengths: { "720p": [] }, ...extra });

test("a plan is built from the request and the files, as the studio would", () => {
  const swap = rules.buildPlanInput({ instruction: "dance on a rooftop" }, ctx([ref("character"), ref("motion", "video", { duration_seconds: 17 })], { mainShape: { width: 1080, height: 1920 } }));
  assert.equal(swap.output.type, "video", "a video reference makes a video");
  assert.equal(swap.output.aspectRatio, "9:16", "shape from the main clip");
  assert.equal(swap.output.duration, 15, "length close to the clip, among the lengths on sale");
  assert.deepEqual(swap.keep, ["character_identity", "face"], "keeps from the roles");
  const asked = rules.buildPlanInput({ instruction: "x", aspect_ratio: "1:1", duration_seconds: 5, changes: [{ element: "location", value: "Tokyo" }, { element: "bogus", value: "y" }] }, ctx([ref("motion", "video")]));
  assert.equal(asked.output.aspectRatio, "1:1");
  assert.equal(asked.output.duration, 5);
  assert.deepEqual(asked.change, { location: "Tokyo" }, "only real change elements");
  const notOnSale = rules.buildPlanInput({ instruction: "x", duration_seconds: 30 }, ctx([ref("motion", "video", { duration_seconds: 4 })]));
  assert.equal(notOnSale.output.duration, 5, "an unpriced length is never used");
});

test("revising keeps the selected result's plan and changes only what was asked", () => {
  const base = { keep: ["face"], change: { lighting: "soft" }, output: { type: "video", aspectRatio: "9:16", resolution: "720p", duration: 10, audio: false } };
  const r = rules.buildPlanInput({ instruction: "smoother motion" }, ctx([ref("character")], { base }));
  assert.deepEqual(r.keep, ["face"]);
  assert.equal(r.change.lighting, "soft");
  assert.equal(r.output.duration, 10);
  assert.equal(r.output.audio, false);
});

test("the agent spends by itself only within the creator's limit, on the server", () => {
  const s = read("../lib/remix/agentChat.ts");
  assert.match(s, /private canAutoSpend\(credits: number\) \{\s*return credits <= this\.limit - this\.spent;/);
  assert.match(s, /parsed\.data\.autoSpendLimit \?\? AUTO_SPEND_DEFAULT/, "automatic up to the fixed amount; bigger requests wait for a click");
  assert.match(s, /startPlannedJob\(this\.userId, this\.projectId, card\.planId, card\.credits, parentVersionId\)/);
  assert.match(s, /this\.spent \+= card\.credits;/, "one budget per message: two steps can't each use the whole limit");
  assert.equal(chatRules.agentChatSchema.safeParse({ messages: [{ role: "user", content: "hi" }], autoSpendLimit: chatRules.AUTO_SPEND_MAX + 1 }).success, false, "capped on the server");
  assert.equal(chatRules.AUTO_SPEND_DEFAULT, 250);
  const prompt = rules.buildStudioAgentSystemPrompt();
  assert.match(prompt, /Never claim something started when the result says it needs a click/);
  assert.match(prompt, /Never try to split work to get under the limit/);
});

test("every paid start re-checks the exact price; one job per plan", () => {
  const a = read("../lib/remix/agentActions.ts");
  assert.match(a, /checkConfirmation\(plan\.estimated_credits, expectedCredits\)/);
  assert.match(a, /idempotencyKey: `agent-\$\{plan\.id\.replace\(\/-\/g, ""\)\}`/);
  assert.match(a, /confirm: true, expected_credits: expectedCredits/);
  const route = read("../app/api/remix/projects/[id]/agent/confirm/route.ts");
  assert.match(route, /const auth = await requireRemixUser\(req\);/);
  assert.match(route, /startPlannedJob\(auth\.userId, projectId/);
});

test("the agent is the studio's front door and reports back when its job ends", () => {
  const page = read("../app/remix/studio/[projectId]/page.tsx");
  // The prompt bar sits under the stage, centred (Charles 2026-11-07: a next-gen gen-AI feel).
  const stage = page.slice(page.indexOf('aria-label="Canvas"'));
  assert.ok(stage.indexOf("<CanvasView") < stage.indexOf("<AgentPrompt") && stage.indexOf("<AgentPrompt") < stage.indexOf("<VersionList"), "the agent bar sits under the result");
  assert.match(page, /Manual settings/);
  assert.match(page, /<details ref={advancedRef} key=\{seed\?\.key \?\? 0\} open=\{seed \? true : undefined\}/, "a pre-fill opens the manual controls");
  const chat = read("../app/remix/studio/[projectId]/AgentChat.tsx");
  assert.match(chat, /Kaizora Agent/);
  assert.match(chat, /if \(!job \|\| !started\.current\.has\(job\.id\) \|\| reported\.current\.has\(job\.id\)\) return;/);
  assert.match(chat, /Credits refunded./);
  assert.doesNotMatch(chat, /Auto-spend up to|<select/, "no spending setting: it runs by itself");
});

test("the agent upscales a video to the size the creator asked for", () => {
  const s = read("../lib/remix/agentChat.ts");
  assert.match(s, /target: args\.target === "1080p" \? "1080p" : "4k"/);
  assert.match(read("../lib/remix/studioAgentRules.ts"), /target: S\("Video upscale size: what the creator asked for \(default 4k\)\.", \{ enum: \["1080p", "4k"\] \}\)/);
});
