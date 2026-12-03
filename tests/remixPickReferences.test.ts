// Charles 2026-11-14/15: "I should be able to pick and choose which images to send over not the
// whole batch"; "I'm trying to make a video. What's wrong?" (the agent asked him to remove his
// video to make a still); "Wan is only generating 5 second videos"; "Wan 2.7 is the correct model".
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const bp = await import(new URL("../lib/remix/blueprintRules.ts", import.meta.url).href);
const sa = await import(new URL("../lib/remix/studioAgentRules.ts", import.meta.url).href);
const { asksForStill } = await import(new URL("../lib/remix/continueRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

const img = { role: "character", media_type: "image", dna_status: "ready", dna: { name: "Cleo" }, duration_seconds: null };
const vid = (seconds: number) => ({ role: "motion", media_type: "video", dna_status: "ready", dna: null, duration_seconds: seconds });
const ctx = (refs: object[], extra: Record<string, unknown> = {}) => ({ refs, mainShape: null, offeredLengths: { "720p": [5, 10, 15], "480p": [5, 10, 15] }, ...extra });

test("a project with a video makes a video unless the creator's own words ask for a still", () => {
  const planType = (request: string | null, prefs?: object) => sa.buildPlanInput({ instruction: "Cleo replaces the woman", output_type: "image" }, ctx([vid(12), img], { request, ...(prefs ? { prefs } : {}) })).output.type;
  assert.equal(planType("Replace the woman in the video with Cleo, keep her pink top"), "video", "the agent's 'image' doesn't win");
  assert.equal(planType("Make a still image of Cleo for the thumbnail"), "image", "their words ask for a still");
  assert.equal(planType("Replace her", { type: "image" }), "image", "the Type switch under the prompt always wins");
  assert.equal(planType(null), "image", "no request known (other callers): as before");
  assert.equal(asksForStill("a poster of Cleo"), true);
  assert.equal(asksForStill("a 10s UGC video of Cleo"), false);
  assert.match(sa.buildStudioAgentSystemPrompt(), /Never ask the creator to remove or delete a reference to make something/);
});

test("a picture in a project with a video is made from the images, not blocked", () => {
  const input = bp.blueprintInputSchema.parse({ instruction: "x", output: { type: "image" } });
  const ref = (id: string, media: string) => ({ id, role: media === "video" ? "motion" : "character", position: 0, media_type: media, dna_status: "ready", dna: {} });
  const withImage = bp.detectConflicts(input, [ref("a", "image"), ref("v", "video")]).find((c: { code: string }) => c.code === "video_reference_for_image");
  assert.equal(withImage.severity, "warning");
  assert.match(withImage.message, /Your video isn't used for a picture: it's made from your images/);
  const videoOnly = bp.detectConflicts(input, [ref("v", "video")]).find((c: { code: string }) => c.code === "video_reference_for_image");
  assert.equal(videoOnly.severity, "blocking");
  assert.match(read("../lib/remix/falImageGenerator.ts"), /const pictures = request\.references\.filter\(\(r\) => r\.media === "image"\);/);
});

test("a length the creator asked for wins over a longer clip (a 10s brief on a 12 s clip is 10 s, not 15)", () => {
  const length = (args: Record<string, unknown>) => sa.buildPlanInput({ instruction: "Swap her", sound: "original", ...args }, ctx([vid(12), img], { request: "swap" })).output.duration;
  assert.equal(length({}), 15, "nothing asked: the clip's length tier, as before");
  assert.equal(length({ duration_seconds: 10 }), 10);
  assert.equal(length({ instruction: "FORMAT: 10s vertical 9:16 character swap remix" }), 10, "the length written in the brief");
});

test("the creator picks which elements go into a generation", () => {
  assert.ok(bp.blueprintInputSchema.safeParse({ instruction: "x", excludeReferenceIds: ["11111111-1111-4111-8111-111111111111"] }).success);
  assert.ok(!bp.blueprintInputSchema.safeParse({ instruction: "x", excludeReferenceIds: ["not-a-uuid"] }).success);
  const plans = read("../lib/remix/blueprints.ts");
  assert.match(plans, /const chosen = \(refs \|\| \[\]\)\.filter\(\(r\) => !leftOut\.has\(r\.id\) &&/);
  assert.match(plans, /Every element is left out of this generation/);
  const worker = read("../lib/remix/worker.ts");
  assert.match(worker, /const planned = new Set\(\(blueprint\.sources \?\? \[\]\)\.map\(\(s\) => s\.referenceId\)\);/, "the render uses the plan's references only");
  const agent = read("../lib/remix/agentChat.ts");
  assert.match(agent, /if \(leftOutCount\) references = references\.filter\(\(r\) => !leftOut\.has\(r\.id\)\);/);
  assert.match(agent, /excludeReferenceIds: this\.excludeReferenceIds/);
  assert.match(read("../app/remix/studio/[projectId]/AgentChat.tsx"), /excludeReferenceIds: readLeftOut\(projectId\)/);
  assert.match(read("../app/remix/studio/[projectId]/IntentPanel.tsx"), /excludeReferenceIds: readLeftOut\(projectId\)/);
  // Manual settings: one eye per picture. The prompt bar: one per element chip, for all its pictures.
  assert.match(read("../app/remix/studio/[projectId]/ReferenceStack.tsx"), /onClick=\{\(\) => selection\.toggle\(ref\.id\)\}/);
  assert.match(read("../app/remix/studio/[projectId]/AgentPrompt.tsx"), /onClick=\{\(\) => selection\.toggleMany\(ids\)\}/);
});
