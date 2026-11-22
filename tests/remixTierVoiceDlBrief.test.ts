// Charles 2026-11-17 testing round: the quality a video is really made at, the voice fix where it is
// heard, 6,000-character prompt boxes, and the Decision Layer's detailed studio brief.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const sa = await import(new URL("../lib/remix/studioAgentRules.ts", import.meta.url).href);
const chat = await import(new URL("../lib/remix/agentChatRules.ts", import.meta.url).href);
const intake = await import(new URL("../lib/remix/intakeRules.ts", import.meta.url).href);
const enhance = await import(new URL("../lib/remix/promptEnhanceRules.ts", import.meta.url).href);
const dl = await import(new URL("../lib/decisionLayerRemixBrief.ts", import.meta.url).href);
const campaign = await import(new URL("../lib/campaigns/remixRules.ts", import.meta.url).href);
const { INSTRUCTION_MAX } = await import(new URL("../lib/remix/blueprintRules.ts", import.meta.url).href);

const ctx = { refs: [{ role: "character", media_type: "image", dna_status: "ready" }], mainShape: null, offeredLengths: { "720p": [20, 25, 30] } };

test("\"Budget 30s but it's actually premium\": the card names the quality it is really made and priced at", () => {
  assert.deepEqual(sa.planTier({ type: "video", duration: 30, quality: "budget" }), { tier: "premium", raised: true });
  assert.deepEqual(sa.planTier({ type: "video", duration: 15, quality: "budget" }), { tier: "budget", raised: false });
  assert.deepEqual(sa.planTier({ type: "video", duration: 20 }), { tier: "premium", raised: false });
  assert.deepEqual(sa.planTier({ type: "image", quality: "standard" }), { tier: "standard", raised: false });

  const long = sa.buildPlanInput({ instruction: "a 30-second DTC ad", output_type: "video", duration_seconds: 30 }, { ...ctx, quality: "budget" });
  assert.equal(long.output.duration, 30);
  assert.match(sa.planSummary(long), /^Premium \(videos over 15 s are Premium only\) · Video · .* · 30 s/);
  const short = sa.buildPlanInput({ instruction: "ad", output_type: "video", duration_seconds: 10 }, { ...ctx, quality: "budget" });
  assert.match(sa.planSummary(short), /^Budget · Video · .* · 10 s/);
  assert.match(sa.planSummary(sa.buildPlanInput({ instruction: "ad", output_type: "video", duration_seconds: 10 }, { ...ctx, quality: "standard" })), /^Standard · /);

  // The switch under the prompt follows: a length over 15 s moves it to Premium; Budget or Standard
  // with such a length puts the length back to Auto.
  const box = read("../app/remix/studio/[projectId]/AgentPrompt.tsx");
  assert.match(box, /if \(v != null && v > 15 && quality !== "premium"\) onQuality\("premium"\);/);
  assert.match(box, /if \(q !== "premium" && showLength && \(prefs\.duration \?\? 0\) > 15\) onPrefs\(\{ \.\.\.prefs, duration: undefined \}\);/);
  assert.match(box, /hint: l > 15 \? "Premium only" : undefined/);
});

test("\"I didn't see where to manually add elevenlabs\": the voice fix is offered under a video, with no model names on screen", () => {
  const canvas = read("../app/remix/studio/[projectId]/CanvasView.tsx");
  assert.match(canvas, /isVideo\s+\? \[studioVoice \? REMAKE_WITH_OWN_VOICE : REMAKE_WITH_STUDIO_VOICE, "Make all shapes and the poster"/);
  assert.match(canvas, /const studioVoice = \(detail\.refineInput\?\.output as \{ voice\?: string \} \| undefined\)\?\.voice === "studio";/);
  // The agent knows the two suggestions.
  const rules = sa.buildStudioAgentSystemPrompt();
  assert.ok(rules.includes(`"${chat.REMAKE_WITH_STUDIO_VOICE}": call plan_remix with revise_selected=true and voice=studio`));
  assert.ok(rules.includes(`"${chat.REMAKE_WITH_OWN_VOICE}": the same with voice=model`));
  // The Voice switch: plain words (Charles 2026-11-15: no model names on the creator's screen).
  const box = read("../app/remix/studio/[projectId]/AgentPrompt.tsx");
  const voiceChip = box.slice(box.indexOf('label="Voice"'), box.indexOf("<QualitySwitch"));
  assert.match(voiceChip, /label: "Studio voice", hint: "a natural studio read, clean and level, the lips follow it"/);
  assert.doesNotMatch(voiceChip, /ElevenLabs|Seedance|Kling|Wan\b/);
});

test("\"Adjust prompt boxes to 6,000\": every prompt box holds what a plan keeps", () => {
  assert.equal(INSTRUCTION_MAX, 6000);
  assert.equal(campaign.REMIX_INSTRUCTION_MAX, 6000, "the campaign request box");
  const box = read("../app/remix/studio/[projectId]/AgentPrompt.tsx");
  assert.match(box, /maxLength=\{PROMPT_MAX\}/);
  assert.match(box, /up to \{PROMPT_MAX\.toLocaleString\("en-US"\)\} characters/);
  assert.doesNotMatch(box, /MAX_MESSAGE_CHARS/);
  assert.match(read("../app/campaigns/RemixAgent.tsx"), /value=\{instruction\} maxLength=\{REMIX_INSTRUCTION_MAX\}/);
  assert.match(read("../app/api/campaigns/[id]/remix/route.ts"), /instruction: text\(body\.instruction, REMIX_INSTRUCTION_MAX\)/);
  const panel = read("../app/remix/studio/[projectId]/IntentPanel.tsx");
  assert.match(panel, /\{input\.instruction\.length\.toLocaleString\("en-US"\)\} \/ \{INSTRUCTION_MAX\.toLocaleString\("en-US"\)\}/);
});

const PLAN = `🎬 REMIX PLAN

OVERVIEW:
Fix the framing and the drifting background.

SHOT 1: Re-framed hero push-in
- What: keep her eyes in frame
- Prompt: "a helmet on a pedestal"`;

const BRIEF = `FORMAT: 10 seconds, 9:16, luxury product ad, locked-off tripod then a slow slider move.
SOURCES OF TRUTH: the silver-and-gold helmet from the uploaded video (gold JAVO lettering, dark blue visor, amber LED rings); the woman in the black blazer (shoulder-length brown hair).
SHOTS: 0-3s medium shot, the helmet on its glowing pedestal, city window behind; 3-6s she lifts it with both hands, her eyes stay in frame; 6-10s slow slider to a close-up of the JAVO lettering, the same window behind.
PERFORMANCE: calm, confident, a small smile; voiceover "Your office, anywhere." ending at 9.4s.
LOOK: warm sunset key light from the left, 50mm, shallow depth of field, clean grade.
SOUND: low servo hum at 4s, soft room tone, voiceover clear over a quiet pulse.
AVOID: the window turning into a golden wall, cropping her face, extra people, text, changed lettering.`;

test("Charles 2026-11-17: the Decision Layer writes a detailed studio brief under its plan", () => {
  const ask = dl.studioBriefInstructions();
  assert.match(ask, new RegExp(`Start it with this line on its own: ${dl.STUDIO_BRIEF_MARKER}`));
  for (const label of ["FORMAT:", "SOURCES OF TRUTH:", "SHOTS:", "PERFORMANCE:", "LOOK:", "SOUND:", "AVOID:"]) assert.ok(ask.includes(`\n${label}`), label);
  assert.match(ask, /the more detail, the better the remake/);
  assert.match(ask, /how the beat fixes what the evaluation found at that moment/);
  assert.match(ask, /name no other app or tool/);

  // Split: the creator reads the plan; the brief goes to the studio.
  const out = dl.splitRemixPlan(`${PLAN}\n\n${dl.STUDIO_BRIEF_MARKER}\n${BRIEF}`);
  assert.equal(out.plan, PLAN);
  assert.equal(out.brief, BRIEF);
  assert.ok(enhance.isFullBrief(out.brief));
  // The model's own markdown and bullets are cleaned; run-together labels go on their own lines.
  const messy = dl.splitRemixPlan(`${PLAN}\n## STUDIO BRIEF\n- **FORMAT:** 10 seconds, 9:16. SOURCES OF TRUTH: the helmet. SHOTS: 0-3s wide; 3-6s close.\n- **AVOID:** extra people.`);
  assert.equal(messy.plan, PLAN);
  assert.equal(messy.brief, "FORMAT: 10 seconds, 9:16.\nSOURCES OF TRUTH: the helmet.\nSHOTS: 0-3s wide; 3-6s close.\nAVOID: extra people.");
  // No brief, or not a real one: the plan alone, as before.
  assert.deepEqual(dl.splitRemixPlan(PLAN), { plan: PLAN, brief: null });
  assert.deepEqual(dl.splitRemixPlan(`${PLAN}\n${dl.STUDIO_BRIEF_MARKER}\nJust make it better.`), { plan: PLAN, brief: null });
  // Too long: cut at a whole line within the studio's limit.
  const long = dl.splitRemixPlan(`${PLAN}\n${dl.STUDIO_BRIEF_MARKER}\n${BRIEF}\n${"SHOTS: 0-1s more detail here.\n".repeat(300)}`);
  assert.ok(long.brief.length <= INSTRUCTION_MAX && long.brief.endsWith("detail here."));
});

test("the brief is the request the studio is sent, planned word for word; without one, the plan as before", () => {
  assert.equal(chat.handOffRequest(PLAN, "a helmet", BRIEF), BRIEF, "a full brief goes as it is");
  assert.deepEqual(enhance.briefPlanArgs(BRIEF).duration_seconds, 10);
  assert.match(chat.handOffRequest(PLAN, "a helmet", "make it nicer"), /^Fix this following the Decision Layer plan below\./, "not a brief: the plan");
  assert.match(chat.handOffRequest(PLAN, "a helmet", null), /^Fix this following the Decision Layer plan below\./);
  // The agent API takes it too.
  const parsed = intake.intakeSchema.parse({ origin: "decision_layer", decisionLayer: { uploadedAssets: [], remixPlan: PLAN, remakeBrief: BRIEF }, rightsConfirmed: true });
  assert.equal(intake.intakeMessage(parsed), BRIEF);

  // Wiring: the plan step sees the frame notes, uses the stronger model with room for the brief,
  // and returns the brief apart from the plan; the page and the studio carry it to the project.
  const route = read("../app/api/decision-layer/agent-chat/route.ts");
  assert.match(route, /const remixFrameNotes = formatFrameNotesForPrompt\(evaluation\?\.frameNotes\);/);
  assert.match(route, /WHAT WAS SEEN, MOMENT BY MOMENT:/);
  assert.match(route, /\$\{studioBriefInstructions\(\)\}`;/);
  assert.match(route, /const chatModelName = isRemixPlan \? AI_MODELS\.flash : AI_MODELS\.lite;/);
  assert.match(route, /const outputTokens = isRemixPlan \? 12000 :/);
  // 2026-11-21: the plan carries the studio's time (withStudioTime, charlesRound1121.test.ts).
  assert.match(route, /message: split \? withStudioTime\(split\.plan\) : cleanedMessage,\s+\.\.\.\(split \? \{ remakeBrief: split\.brief \} : \{\}\),/);
  // 2026-11-22: no lip-sync-only path any more.
  assert.match(read("../app/decision-layer/page.tsx"), /remakeBrief: typeof data\.remakeBrief === "string" \? data\.remakeBrief : null,/);
  assert.match(read("../app/remix/studio/[projectId]/page.tsx"), /remixPlan: session\.remixPlan,\s+remakeBrief: session\.remakeBrief,/);
});
