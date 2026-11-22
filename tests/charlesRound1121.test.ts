// Charles 2026-11-21: his helmet ad's bad lip sync passed the Decision Layer (90, then 97 on Full); the
// lip sync repair ran on fal (126 s, charged) but the studio said "Failed to fetch"; the plan said "2 hours
// 15 minutes" for a studio job of about 6; and coming back to a decision lost its video, so "Fix it in
// the Remix Studio" wrote a plan and sent nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const probe = await import(new URL("../lib/remix/syncProbeRules.ts", import.meta.url).href);
const checks = await import(new URL("../lib/remix/checkRules.ts", import.meta.url).href);
const lipRules = await import(new URL("../lib/remix/lipSyncRules.ts", import.meta.url).href);
const brief = await import(new URL("../lib/decisionLayerRemixBrief.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

// The loudness of Charles's clip ("kaizora-remix-10-second vertical 9_16 UGC product ad… (2).mp4"), one
// reading per tenth of a second, measured from its soundtrack: she speaks to 7.7 s, then silence.
const CHARLES_DB = [
  -61.7, -20.8, -16.2, -20.2, -17.7, -17.7, -17.3, -15.7, -16.1, -16.8, -26.9, -16.1, -15.6, -13.8, -13.7, -20.5, -14.6, -14.9, -16, -15.6, -16.1, -17.4,
  -18.1, -27.6, -31.3, -40.7, -45, -49.1, -26.3, -18.9, -18.6, -15.1, -20.6, -28.4, -34.3, -14.4, -17.8, -14.6, -15.6, -18.4, -13.1, -18.6, -39.7, -16.3,
  -17, -21.2, -27.7, -19.2, -42.3, -19.7, -16.2, -16.4, -17.5, -15, -14.8, -18.2, -26.1, -36.4, -41.7, -47.6, -15.8, -17, -33.1, -17.4, -15.3, -22.2, -23,
  -29.8, -27.7, -18.2, -13.9, -16.7, -15.6, -18.8, -15.8, -15.7, -18.3, -45.6, -48.2, -52.9, -62.4, -62.5, -62.6, -63.5, -63.3, -63.7, -62.2, -62.6, -61.8,
  -61, -60.4, -61.2, -59.6, -57.7, -58.1, -57, -57.7, -57, -56.9, -56.4, -55.6, -56.3, -55.2, -55.7, -56.5, -57.1, -56.5, -55.3, -55.7, -55, -56.4, -56.6,
  -55.1, -55.7, -55.5, -56.1, -56, -55.6, -55.9, -56.9, -56.5, -54.6, -55.9, -56.5, -55.4, -56.2, -56.5, -55.8, -55.8, -55.6, -56, -55, -57, -55.7, -55.4,
  -55.8, -55.6, -55.4, -56, -57.3, -56, -56, -55.6, -56.3, -56, -55.7, -55.4, -56.4,
];

// Her mouth in the probe's frames, as seen frame by frame (the checker is asked the same).
const SEEN: Record<string, string> = {
  "2.2": "slightly_open", "2.3": "open", "2.4": "open", "2.5": "closed", "2.6": "slightly_open", "2.7": "slightly_open",
  "5.4": "slightly_open", "5.5": "open", "5.6": "open", "5.7": "slightly_open", "5.8": "closed", "5.9": "closed",
  // The last words with her lips closed, then her mouth talking after the voice has stopped.
  "7.4": "slightly_open", "7.5": "closed", "7.6": "closed", "7.7": "open", "7.8": "slightly_open", "7.9": "slightly_open", "8.0": "open", "8.1": "open", "8.2": "slightly_open", "8.3": "closed",
};

const modelSaid = (difference: string) => JSON.stringify({ speaker_on_screen: true, words: [], gaps: [], timing: "with", checks: [{ element: "lip_sync", difference, reason: "" }] });

test("the timing probe looks where the voice stops, measured from the sound", () => {
  const mask = probe.voiceMask(CHARLES_DB);
  const plan = probe.probePlan(mask);
  assert.deepEqual(plan.stops, [2.5, 5.7, 7.7], "a breath between words is not a stop");
  assert.deepEqual(
    plan.frames.filter((f: { stop: number }) => f.stop === 2).map((f: { t: number; voice: boolean }) => `${f.t.toFixed(1)}${f.voice ? "v" : ""}`),
    ["7.4v", "7.5v", "7.6v", "7.7", "7.8", "7.9", "8.0", "8.1", "8.2", "8.3"],
    "the last words, and the 0.7 s after them",
  );
  assert.ok(plan.frames.length <= probe.MAX_PROBE_FRAMES);
  assert.equal(probe.voiceMask(Array.from({ length: 80 }, (_, i) => -20 - (i % 3))), null, "music all the way through: no pauses to measure from");
  assert.equal(probe.voiceMask(Array.from({ length: 80 }, () => -70)), null, "silence");
  // Loudness from samples: a full-scale square wave is 0 dB, silence is very low.
  const db = probe.loudnessDb(Float32Array.from({ length: 3200 }, (_, i) => (i < 1600 ? (i % 2 ? 1 : -1) : 0)), 16000);
  assert.equal(Math.round(db[0]), 0);
  assert.ok(db[1] < -100);
});

test("Charles's clip: the mouth talks after the voice, and the check now fails it", () => {
  const plan = probe.probePlan(probe.voiceMask(CHARLES_DB));
  const mouths = plan.frames.map((f: { t: number }) => SEEN[f.t.toFixed(1)]);
  const found = probe.probeFinding(plan, mouths);
  // The mouth opens again at 7.9 s and is still moving to 8.4 s (the movement rule widens the open run).
  assert.deepEqual(found.gaps, [{ kind: "talking_without_sound", from: 7.9, to: 8.4 }]);
  assert.deepEqual(found.lateLips, [7.7], "lips closed on the last words, open after them");
  assert.equal(probe.probeLevel(found), "noticeable");

  // What happened on staging: the whole-clip check said "minor" (90) or "none" (97), both passes.
  assert.equal(checks.lipSyncFromAnswer(modelSaid("minor")).lip_sync.verdict, "pass");
  const now = checks.lipSyncFromAnswer(modelSaid("none"), 80, found).lip_sync;
  assert.equal(now.score, 75);
  assert.equal(now.verdict, "weak", "the repair is now the first thing in the fix plan");
  assert.match(now.reason, /^The mouth keeps talking after the voice stops \(7\.9–8\.4 s\); the lips close on the last words/);
});

test("a clip in sync, or a mouth the checker can't see, is never failed by the probe", () => {
  const plan = probe.probePlan(probe.voiceMask(CHARLES_DB));
  const settled = plan.frames.map((f: { t: number; voice: boolean }) => (f.voice ? "open" : "closed"));
  const calm = probe.probeFinding(plan, settled);
  assert.deepEqual(calm, { gaps: [], lateLips: [], seen: plan.frames.length });
  assert.equal(probe.probeLevel(calm), null);
  assert.equal(checks.lipSyncFromAnswer(modelSaid("none"), 80, calm).lip_sync.score, 97);
  // The mouth just after the last sound (closing) is not talking: only from 0.2 s on.
  const closing = plan.frames.map((f: { t: number; voice: boolean; stop: number }) => (f.voice ? "open" : plans(f) < 0.2 ? "open" : "closed"));
  function plans(f: { t: number; stop: number }) {
    return Math.round((f.t - plan.stops[f.stop]) * 10) / 10;
  }
  assert.equal(probe.probeLevel(probe.probeFinding(plan, closing)), null);
  assert.equal(probe.probeFinding(plan, plan.frames.map(() => "hidden")), null, "nothing seen, nothing said");
  // A voice-over (nobody speaking on screen) is still left out, whatever the probe says.
  const voiceOver = JSON.stringify({ speaker_on_screen: false, checks: [] });
  assert.deepEqual(checks.lipSyncFromAnswer(voiceOver, 80, { gaps: [{ kind: "talking_without_sound", from: 1, to: 2 }], lateLips: [], seen: 9 }), {});
});

test("the checker's answer about the mouths is read safely", () => {
  assert.deepEqual(probe.parseMouthAnswer('{"frames":[{"frame":2,"mouth":"open"},{"frame":9,"mouth":"open"},{"frame":1,"mouth":"wide"}]}', 3), ["hidden", "open", "hidden"]);
  assert.deepEqual(probe.parseMouthAnswer("```json\n{\"frames\":[{\"frame\":1,\"mouth\":\"closed\"}]}\n```", 2), ["closed", "hidden"]);
  assert.deepEqual(probe.parseMouthAnswer("not json", 2), ["hidden", "hidden"]);
  const prompt = probe.buildMouthProbePrompt(4);
  assert.match(prompt, /4 still frames/);
  assert.match(prompt, /Never identify the person/);
  assert.doesNotMatch(prompt, /voice is heard|silent/i, "the checker is never told where the sound stops: it judges the mouth alone");
});

test("half a second of talking with no sound is a fault, not a slip", () => {
  const ev = (from: number, to: number) => ({ speakerOnScreen: true, words: [], gaps: [{ kind: "talking_without_sound", from, to }], timing: "with" });
  assert.equal(checks.syncLevelFromEvidence(ev(7.7, 8.2)), "noticeable");
  assert.equal(checks.syncLevelFromEvidence(ev(7.7, 9.3)), "major");
  assert.equal(checks.syncLevelFromEvidence(ev(7.7, 8.0)), null, "under 0.4 s is the model's timing, not a fault");
});

test("the studio's and the Decision Layer's lip sync check run the probe beside the whole-clip check", () => {
  const c = read("../lib/remix/consistency.ts");
  assert.match(c, /const probe = probeLipTiming\(video\);/, "started at the same time");
  assert.match(c, /const rated = lipSyncFromAnswer\(answer, threshold, await probe\);/);
  assert.match(c, /extractFramesAt\(video, plan\.frames\.map\(\(f\) => f\.t \+ PROBE_STEP \/ 2\)\)/, "each frame where the sound was measured");
  assert.match(c, /lip timing probe skipped/, "a probe failure never fails the check");
  assert.match(read("../app/api/decision-layer-video/evaluate/route.ts"), /rateLipSync\(videoBuffer\)/, "the Decision Layer uses the same check");
});

test("a lip sync that outlives its request is picked up, never lost or charged twice", () => {
  const run = { requestId: "01a1feb2-7e4d-77e0-b174-8b624c051363", reservationId: "r1", credits: 120, seconds: 14.7, startedAt: 1000 };
  assert.deepEqual(lipRules.parseLipSyncRun(JSON.stringify(run)), run);
  assert.equal(lipRules.parseLipSyncRun('{"requestId":"../etc"}'), null);
  assert.equal(lipRules.parseLipSyncRun("nope"), null);
  assert.equal(lipRules.lipSyncRunLost(run, 1000 + lipRules.LIP_SYNC_RUN_MAX_AGE_MS + 1), true);
  assert.equal(lipRules.lipSyncRunLost(run, 1000 + 60_000), false);
  assert.ok(lipRules.LIP_SYNC_WAIT_MS <= 60_000, "answered well before Railway drops a request held open (about 2 minutes)");
  assert.ok(lipRules.LIP_SYNC_BACKGROUND_MS >= 10 * 60_000, "the server waits long enough for a minute of video");

  const src = read("../lib/remix/lipSync.ts");
  assert.match(src, /fal\.queue\.submit\(LIP_SYNC_MODEL/, "handed to fal's queue, not held open");
  assert.ok(src.indexOf("await writeRun(folder, run);") < src.indexOf("await awaitRun(v, run, until)"), "written down before the wait");
  assert.match(src, /const earlier = await readRun\(folder\);/, "the next ask finds it");
  assert.match(src, /return await settleRun\(userId, target, v, earlier, true\);/, "saved without a new charge");
  assert.match(src, /finishInBackground\(userId, target, v, run, false\);\n      return stillRunning\(run, false\);/, "still running: the server finishes it and saves the video");
  assert.match(src, /\} else if \(finishing\.has\(earlier\.requestId\)\) \{\n      return stillRunning\(earlier, true\);/, "asked again meanwhile: running, no new charge");
  assert.match(src, /await dropRun\(v, run, "remix lip sync failed"\);/, "fal failed later: the credits come back");
  const agent = read("../lib/remix/agentChat.ts");
  assert.match(agent, /card\.auto = \{ status: "started", note \};/);
  const chat = read("../app/remix/studio/[projectId]/AgentChat.tsx");
  assert.match(chat, /a\.auto\?\.status === "started"\)\) onToolRunning\?\.\(\);/, "the canvas looks for the new version");
  assert.match(chat, /if \(running\?\.running === true\) \{/, "a confirmed lip sync too");
  const studio = read("../app/remix/studio/[projectId]/page.tsx");
  assert.match(studio, /onToolRunning=\{watchForToolVersion\}/);
  assert.match(studio, /for \(let i = 0; i < 90; i\+\+\) \{\n          await new Promise\(\(r\) => setTimeout\(r, 10_000\)\);/, "every 10 s for up to 15 minutes");
  assert.match(src, /if \(run && !lipSyncRunLost\(run, Date\.now\(\)\)\) return \{ url: null, credits: 0, running: true/, "priced at nothing while it runs");
  assert.match(read("../app/api/remix/projects/[id]/agent/route.ts"), /export const maxDuration = 300;/, "the agent's own request no longer stops at 120 s");
});

test("the fix plan gives the studio's time, and fixes the lips with everything else when they are off", () => {
  const plan = "🎬 REMIX PLAN\n\nSHOT 1: Cut\n- What: x\n- Time: 45 minutes\n\n🎵 AUDIO STRATEGY:\nKeep the voice.\n\n⏱️ TOTAL ESTIMATED TIME: 2 hours 15 minutes";
  const out = brief.withStudioTime(plan);
  assert.doesNotMatch(out, /45 minutes|2 hours/);
  assert.match(out, /⏱️ TIME IN THE REMIX STUDIO: about 6 minutes\./);
  assert.match(out, /- What: x\n\n🎵 AUDIO STRATEGY:/);
  assert.equal(brief.lipSyncPlanRule({ lipSync: { score: 90, weak: false } }), "");
  // 2026-11-22: one of the fixes, never the only one (Charles: "we have to fix the entire video").
  const rule = brief.lipSyncPlanRule({ lipSync: { score: 75, weak: true, reason: "The mouth keeps talking." } });
  assert.match(rule, /^- The lips are out of sync with the voice \(75\/100\): The mouth keeps talking\. Fix this as ONE of the shots/);
  assert.match(rule, /still fix every other weakness the evaluation found: the plan fixes the whole video, never only the lips/);
  assert.doesNotMatch(rule, /SHOT 1 MUST/);
  const route = read("../app/api/decision-layer/agent-chat/route.ts");
  assert.doesNotMatch(route, /TOTAL ESTIMATED TIME|- Time: \[Estimated time\]/);
  assert.match(route, /message: split \? withStudioTime\(split\.plan\) : cleanedMessage,/);
  assert.match(route, /\$\{lipSyncPlanRule\(evaluation\)\}/);
});

test("a decision comes back with its file, and never hands off without one", () => {
  const page = read("../app/decision-layer/page.tsx");
  assert.match(page, /void keepFiles\(uploadedFiles\.map/, "kept in this browser");
  assert.match(page, /if \(!wanted \|\| fileSetHash\(restored\) !== wanted\)/, "only the decision's own files come back");
  assert.match(page, /void forgetKeptFiles\(\);/, "a new decision forgets them");
  const guard = page.indexOf("if (uploadedFiles.length === 0) {");
  assert.ok(guard > 0 && guard < page.indexOf('fetch("/api/decision-layer/agent-chat", {\n                method: "POST",\n                headers: { "Content-Type": "application/json" },\n                body: JSON.stringify({\n                  messages: [...agentMessages, msg],'), "said before a plan is written for nothing");
  assert.match(read("../app/decision-layer/DecisionResults.tsx"), /!main && p\.onAddFiles \? <AddFileAgain onAdd=\{p\.onAddFiles\} \/>/);
  // 2026-11-21: kept through the shared browser file store (lib/browserFiles.ts).
  const kept = read("../app/decision-layer/keptFiles.ts");
  assert.match(kept, /maxAgeMs: 24 \* 60 \* 60 \* 1000/);
  assert.match(read("../lib/browserFiles.ts"), /new File\(\[f\.blob\], f\.name, \{ type: f\.type, lastModified: f\.lastModified \}\)/, "the same name, size and date: the same file to the stale check");
});

test("the Decision Layer listens on the Pro model like the rest of the decision", () => {
  const src = read("../app/api/decision-layer/analyze/video-analysis.ts");
  const listen = src.slice(src.indexOf("async function listenToAudioTrack"), src.indexOf("async function listenToAudioTrack") + 400);
  assert.match(listen, /model: DECISION_LAYER_PRIMARY_MODEL,/);
  assert.doesNotMatch(src, /AI_MODELS\.flash/);
});

test("one way to approve a paid step above the limit: the card's button, which says why it waits", () => {
  const agent = read("../lib/remix/agentChat.ts");
  assert.match(agent, /Tell the creator to press the button on the card to start it; do not ask them to reply yes/);
  const chat = read("../app/remix/studio/[projectId]/AgentChat.tsx");
  assert.match(chat, /More than the \{AUTO_SPEND_DEFAULT\} credits the agent spends on its own, so it waits for you\./);
  assert.match(chat, /\{card\.kind === "generate" \? "Generate" : "Start"\} · \{price\}/);
});

test("while the plan is written, the Decision Layer says it in Charles's words", () => {
  const results = read("../app/decision-layer/DecisionResults.tsx");
  assert.match(results, /export const PREPARING_STUDIO = "Creating Remix Plan Then Sending To Remix Studio…";/);
  assert.match(results, /const fixLabel = p\.preparingStudio \? PREPARING_STUDIO/);
  assert.match(results, /busyText=\{p\.preparingStudio \? PREPARING_STUDIO : undefined\}/);
});

// Davis 2026-11-21: "Decision layer still can not catch lip sync issues."
test("a mouth still moving after the voice stops is caught, even called only 'slightly open'", () => {
  const plan = probe.probePlan(probe.voiceMask(CHARLES_DB));
  const soft: Record<string, string> = {
    ...Object.fromEntries(plan.frames.map((f: { t: number }) => [f.t.toFixed(1), "slightly_open"])),
    "7.7": "open", "7.8": "slightly_open", "7.9": "slightly_open", "8.0": "slightly_open", "8.1": "open", "8.2": "slightly_open", "8.3": "closed",
  };
  const found = probe.probeFinding(plan, plan.frames.map((f: { t: number }) => soft[f.t.toFixed(1)]));
  assert.deepEqual(found.gaps, [{ kind: "talking_without_sound", from: 8, to: 8.4 }], "opening and closing again with no sound");
  assert.equal(probe.probeLevel(found), "noticeable");

  // At rest after the last word: one shape held (closed, or a smile), or a single change, is not talking.
  for (const rest of ["closed", "slightly_open"]) {
    const calm = probe.probeFinding(plan, plan.frames.map((f: { t: number; voice: boolean }) => (f.voice ? "open" : rest)));
    assert.equal(probe.probeLevel(calm), null, rest);
  }
  const blink = plan.frames.map((f: { t: number; voice: boolean; stop: number }) => (f.voice ? "open" : f.t - plan.stops[f.stop] >= 0.45 ? "slightly_open" : "closed"));
  assert.equal(probe.probeLevel(probe.probeFinding(plan, blink)), null, "one change is a mouth settling, not talking");

  const c = read("../lib/remix/consistency.ts");
  assert.match(c, /console\.log\(\n      "\[remix\/consistency\] lip timing probe",/, "every probe is in the server log, caught or not");
  assert.match(c, /console\.log\("\[remix\/consistency\] lip sync", JSON\.stringify\(\{ rated: rated\[SYNC_ELEMENT\] \?\? null, answer: answer\.slice\(0, 1500\) \}\)\);/);
});
