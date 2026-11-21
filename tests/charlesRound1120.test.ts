// Charles's 2026-11-19/20 round: the Decision Layer runs in 1-4 minutes with a limit on every step,
// catches bad lip sync from what it sees (and the creator can ask for the repair), the results and past
// decisions laid out as he asked, the mic instead of the old chat link, and in the studio: a 15 s video
// can be upscaled, and Arabic captions are drawn in a font that has Arabic letters.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const timing = await import(new URL("../lib/decisionLayerTiming.ts", import.meta.url).href);
const checks = await import(new URL("../lib/remix/checkRules.ts", import.meta.url).href);
const lip = await import(new URL("../lib/decisionLayerLipSyncRules.ts", import.meta.url).href);
const rules = await import(new URL("../lib/remix/agentChatRules.ts", import.meta.url).href);
const up = await import(new URL("../lib/remix/upscaleRules.ts", import.meta.url).href);
const cap = await import(new URL("../lib/remix/captionRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

// ── Speed ──────────────────────────────────────────────────────────────

// 2026-11-21: Charles asked for up to 8 minutes ("The current time limit is not near enough time").
test("every step of a video analysis has a limit, and the worst case stays within eight minutes", async () => {
  const l = timing.VIDEO_STAGE_LIMITS_MS;
  assert.ok(l.describe + l.score + Math.max(l.coaching, l.alignment) <= timing.VIDEO_ANALYSIS_LIMIT_MS - 30_000, "the needed steps, one after another, with room for the upload");
  assert.equal(timing.VIDEO_ANALYSIS_LIMIT_MS, 8 * 60_000);
  assert.ok(l.lipSync <= timing.VIDEO_ANALYSIS_LIMIT_MS);
  assert.ok(l.music <= 90_000, "a Replicate cold start never holds the decision");
  assert.equal(timing.framesFor("fast"), 24);
  assert.equal(timing.framesFor("full"), 40);
  assert.equal(timing.framesFor(null), 24, "Fast is the default");

  const late = new Promise((r) => setTimeout(() => r("late"), 50));
  await assert.rejects(timing.withTimeLimit(late, 5, "scoring"), (e: unknown) => timing.isStageTimeout(e) && (e as { stage: string }).stage === "scoring");
  assert.equal(await timing.withTimeLimit(Promise.resolve("on time"), 50, "x"), "on time");
  const quiet: string[] = [];
  assert.equal(await timing.orFallback(new Promise(() => undefined), 5, "music check", null, (m: string) => quiet.push(m)), null);
  assert.match(quiet[0], /music check left out/);
  assert.equal(await timing.orFallback(Promise.reject(new Error("down")), 50, "sound", "fallback", () => undefined), "fallback");
  assert.equal(timing.remainingMs(150_000, 1_000, 101_000), 50_000);
  assert.equal(timing.remainingMs(150_000, 1_000, 999_000), 2_000, "never below the floor");
});

test("the frames, sound and music are read together, then the scores, then the plan and pricing together", () => {
  const a = read("../app/api/decision-layer/analyze/video-analysis.ts");
  const describe = a.indexOf("const describeWork = withTimeLimit(");
  const audio = a.indexOf("const audioWork: Promise<AudioAnalysis>");
  const music = a.indexOf("const musicWork: Promise<AudioIntelligence | null>");
  const awaitDescribe = a.indexOf("await describeWork;");
  assert.ok(describe > 0 && describe < awaitDescribe && audio < awaitDescribe && music < awaitDescribe, "all three start before any is awaited");
  assert.match(a, /classifyMusicFromVideo\(soundTrack, "audio\/mpeg", replicate, musicStop\.signal\)/, "the Replicate runs are cancelled when over");
  assert.match(a, /signal,\n        \},/);
  assert.match(a, /scoreVideoAxes\(frames, descriptionWithFullAudio, creatorContext, knowledgeTier\),\n    VIDEO_STAGE_LIMITS_MS\.score,/);
  assert.match(a, /await Promise\.all\(\[\n    generateCoachingAndPricing\(/, "coaching and the edits run together");
  assert.match(a, /orFallback\(generateParsedJson\(coachModel, "coaching \+ pricing"\), VIDEO_STAGE_LIMITS_MS\.coaching/);
  // 2026-11-21: one call on the Pro model (Charles: "Flash model may not be the best choice"), still beside the frames.
  assert.match(a, /async function listenToAudioTrack[\s\S]{0,700}model: DECISION_LAYER_PRIMARY_MODEL,/, "the sound is one call, not two");
  const route = read("../app/api/decision-layer-video/evaluate/route.ts");
  assert.match(route, /framesFor\(formData\.get\("analysisMode"\)\)/);
  assert.match(route, /orFallback\(lipSyncWork, remainingMs\(VIDEO_STAGE_LIMITS_MS\.lipSync, lipSyncStarted\), "lip sync", null\)/);
  assert.match(route, /if \(isStageTimeout\(error\)\) \{/);
  assert.ok(route.indexOf("isStageTimeout(error)") < route.indexOf("forceDeduct(") || route.indexOf("forceDeduct(") < route.indexOf("} catch (error: any)"), "a run stopped for time is never charged");
  const page = read("../app/decision-layer/page.tsx");
  assert.match(page, /const maxRetries = fileMode === "video" \? 2 : 1;/);
  assert.match(page, /clockNow\(\) - attemptStartedAt > QUICK_FAILURE_MS;/, "a run that failed after minutes isn't run again on its own");
});

// ── Lip sync ───────────────────────────────────────────────────────────

const answer = (o: Record<string, unknown>) => JSON.stringify(o);
const words = (marks: string[]) => marks.map((mouth, i) => ({ t: i * 0.8, word: `w${i}`, mouth }));

test("lip sync is rated from what the checker saw, never better than its own level", () => {
  assert.equal(checks.syncCheckFps(15), 10, "a b, m or p closes the lips for a tenth of a second");
  assert.equal(checks.syncCheckFps(60), 4);
  assert.equal(checks.syncCheckFps(120), 2);
  assert.equal(checks.syncCheckFps(null), 10);

  // Charles's clip: rated "minor" (90, a pass), while a third of the checked words didn't match.
  const drift = checks.lipSyncFromAnswer(answer({
    speaker_on_screen: true,
    words: words(["matches", "off", "matches", "off", "off", "matches", "matches", "matches", "hidden"]),
    gaps: [],
    timing: "with",
    checks: [{ element: "lip_sync", difference: "minor", reason: "One brief slip." }],
  })).lip_sync;
  assert.equal(drift.score, 75);
  assert.equal(drift.verdict, "weak");
  assert.match(drift.reason, /^3 of 8 checked words don't match the mouth \("w1" at 0\.8 s/);

  const silentTalk = checks.lipSyncFromAnswer(answer({
    speaker_on_screen: true, words: [], timing: "with",
    gaps: [{ kind: "talking_without_sound", from: 8, to: 10.5 }],
    checks: [{ element: "lip_sync", difference: "none", reason: "" }],
  })).lip_sync;
  assert.equal(silentTalk.score, 50, "2.5 s of talking with no sound is major");
  assert.match(silentTalk.reason, /the mouth talks with no sound at 8\.0–10\.5 s/i);

  const behind = checks.lipSyncFromAnswer(answer({ speaker_on_screen: true, words: words(["matches", "matches", "matches"]), gaps: [], timing: "behind", checks: [{ element: "lip_sync", difference: "none", reason: "" }] })).lip_sync;
  assert.equal(behind.verdict, "weak", "a voice behind the lips is noticeable");

  const clean = checks.lipSyncFromAnswer(answer({ speaker_on_screen: true, words: words(["matches", "matches", "matches", "matches"]), gaps: [{ kind: "sound_without_talking", from: 1, to: 1.2 }], timing: "with", checks: [{ element: "lip_sync", difference: "none", reason: "In sync." }] })).lip_sync;
  assert.equal(clean.score, 97, "a 0.2 s blip is not a fault");
  assert.equal(clean.verdict, "pass");

  const modelWorse = checks.lipSyncFromAnswer(answer({ speaker_on_screen: true, words: [], gaps: [], timing: "unclear", checks: [{ element: "lip_sync", difference: "major", reason: "Out of sync." }] })).lip_sync;
  assert.equal(modelWorse.score, 50, "too little evidence: the model's own level stands");

  assert.deepEqual(checks.lipSyncFromAnswer(answer({ speaker_on_screen: false, words: [], gaps: [], timing: "unclear", checks: [] })), {}, "a voice-over: nothing to rate");
  assert.deepEqual(checks.lipSyncFromAnswer(answer({ checks: [{ element: "lip_sync", difference: "not_visible", reason: "Nobody on screen." }] })), {});
  assert.deepEqual(checks.lipSyncFromAnswer("not json"), {}, "no answer: left out, never made up");
  assert.deepEqual(checks.lipSyncFromAnswer(answer({ words: [{ t: "x" }, null], gaps: "no", checks: [{ element: "lip_sync", difference: "none", reason: "" }] })).lip_sync.score, 97, "broken evidence is ignored, not fatal");

  const prompt = checks.buildLipSyncCheckPrompt();
  assert.match(prompt, /closed-lip sound \(m, b, p/);
  assert.match(prompt, /"talking_without_sound"/);
  const c = read("../lib/remix/consistency.ts");
  // 2026-11-21: the timing probe's finding is passed in too (charlesRound1121.test.ts).
  assert.match(c, /return lipSyncFromAnswer\(result\.response\.text\(\), threshold, await probe\);/);
});

test("the creator can ask for the lip sync repair on a clip the check passed", () => {
  const passed = { decision: "not-yet", lipSync: { score: 90, weak: false, reason: "One brief slip." } };
  const handed = lip.withCreatorLipSyncFix(passed);
  assert.deepEqual(handed.lipSync, { score: 90, weak: true, reason: "One brief slip.", byCreator: true });
  assert.equal(passed.lipSync.weak, false, "the decision itself is unchanged");
  assert.equal(lip.withCreatorLipSyncFix({ decision: "no" }).lipSync, undefined, "nobody rated speaking: nothing to repair");
  const message = rules.handOffRequest("plan", "", null, lip.lipSyncFinding(handed));
  assert.equal(rules.isLipSyncHandOff(message), true, "the studio runs the lip sync tool on the clip, no remake");
  assert.match(message, /I can see it, though the Decision Layer's check rated it 90\/100/);
  const page = read("../app/decision-layer/page.tsx");
  assert.match(page, /if \(buttonId === "create_remix_plan" \|\| buttonId === "fix_lip_sync"\) \{/);
  assert.match(page, /const handEvaluation = lipSyncOnly \? withCreatorLipSyncFix\(evaluation\) : evaluation;/);
  assert.match(page, /evaluation: handEvaluation,/);
  assert.match(page, /if \(validAssets\.length > 0 && uploadFailures\.length === 0\) \{\n            router\.push\("\/remix\/studio\/regenerate\/new"\);/, "one click to the studio");
});

// ── Layout ─────────────────────────────────────────────────────────────

test("results: fix plan beside the moments, no 'what works' or 'what I saw', the web full width with the road under it", () => {
  const r = read("../app/decision-layer/DecisionResults.tsx");
  assert.doesNotMatch(r, /title="What works/, "no 'what works, what doesn't' card");
  assert.doesNotMatch(r, /e\.whatISaw|seenTitle/, "no 'what I saw' card");
  assert.match(r, /\$\{both \? "lg:grid-cols-2" : ""\}/, "side by side when both are there");
  const web = r.indexOf('title="Readiness, axis by axis"');
  const road = r.indexOf("The road to ready");
  const pricing = r.indexOf('title="What it can sell for"');
  assert.ok(pricing > 0 && web > pricing && road > web, "the web comes last, with the road to ready inside the same card");
  assert.match(r, /<ReadinessRadar scores=\{axes\} size=\{300\} legend=\{false\} \/>/);
  assert.match(r, /<DecisionDetails evaluation=\{e\} mediaKind=\{main\?\.type\} onSeek=\{seek\} \/>/, "under the decision and the agent, full width");
  assert.match(r, /Fix the lip sync/);
});

test("talking it through is the studio's mic, on the start screen and beside every decision", () => {
  const quick = read("../app/decision-layer/QuickStart.tsx");
  assert.doesNotMatch(quick, /Rather talk it through|onTalk/);
  assert.match(quick, /useDictation\(/);
  assert.match(read("../app/decision-layer/DecisionResults.tsx"), /const dictation = useDictation\(/);
  assert.match(read("../app/remix/studio/[projectId]/AgentPrompt.tsx"), /import \{ useDictation, withSpoken \} from "@\/app\/hooks\/useDictation";/, "one mic for both");
  const hook = read("../app/hooks/useDictation.ts");
  assert.match(hook, /export function withSpoken/);
});

test("past decisions open in the new look, with the agent", () => {
  const detail = read("../app/decision-layer/history/[id]/page.tsx");
  assert.match(detail, /<DecisionSummary/);
  assert.match(detail, /<DecisionDetails evaluation=\{evaluation\} mediaKind=\{entry\.media_type\} \/>/);
  assert.match(detail, /<AgentPanel/);
  assert.match(detail, /phase: "companion",/);
  assert.doesNotMatch(detail, /SavedEvaluationView/);
  const list = read("../app/decision-layer/history/page.tsx");
  assert.match(list, /import \{ Page, VERDICT, tone \} from "@\/app\/decision-layer\/DecisionResults";/);
  assert.match(list, /entry\.confidence !== score/, "confidence only when it isn't the readiness again");
});

// ── Studio: upscale and captions ──────────────────────────────────────

test("a 15 s video can be upscaled and is priced as 15 s", () => {
  const opts = { kind: "video", level: "standard", target: "4k" };
  assert.equal(up.upscaleProblem(opts, { width: 720, height: 1280, seconds: 15.06 }), null, "Wan's 15 s is 15.06 s on file");
  assert.equal(up.upscaleVideoBlocks(15.06), 3, "not 4 blocks (16 credits) for a hair over");
  assert.equal(up.upscaleVideoBlocks(15), 3);
  assert.equal(up.upscaleVideoBlocks(10.04), 2);
  assert.equal(up.upscaleVideoBlocks(16), 4);
  assert.equal(up.upscaleVideoBlocks(null), 1);
  assert.match(up.upscaleProblem(opts, { width: 720, height: 1280, seconds: 15.4 }), /up to 15 seconds/);
  assert.match(up.upscaleProblem(opts, { width: 720, height: 1280, seconds: null }), /length couldn't be read/, "not the 15 s message");
  // Premium Topaz 4K ($0.26/s, 29 credits per 5 s) keeps a 40% margin at $0.077 a credit even at the slack.
  const worst = (5 + up.UPSCALE_LENGTH_SLACK_SECONDS) * 0.26;
  assert.ok((29 * 0.077 - worst) / (29 * 0.077) >= 0.4);
});

test("Arabic captions are drawn in a font with Arabic letters; scripts no bundled font has get the files only", () => {
  assert.equal(cap.captionStyleFor("Just got my hands on it."), "Caption");
  assert.equal(cap.captionStyleFor("جربت الخوذة الجديدة اليوم"), "CaptionWide");
  assert.equal(cap.captionStyleFor("שלום לכולם"), "CaptionWide");
  assert.equal(cap.captionStyleFor("नमस्ते दोस्तों"), null);
  assert.equal(cap.captionStyleFor("こんにちは"), null);
  const arabic = cap.groupIntoCues([
    { text: "جربت", start: 0, end: 0.3 },
    { text: "الخوذة؟", start: 0.3, end: 0.8 },
    { text: "رائعة", start: 0.9, end: 1.2 },
  ]);
  assert.equal(arabic.length, 2, "the Arabic question mark ends a line");
  assert.equal(cap.canBurnCaptions(arabic), true);
  assert.equal(cap.canBurnCaptions([{ start: 0, end: 1, text: "नमस्ते" }]), false);
  const ass = cap.toAss(arabic, { width: 720, height: 1280 });
  assert.match(ass, /Style: Caption,Liberation Sans,/);
  assert.match(ass, /Style: CaptionWide,DejaVu Sans,/);
  assert.match(ass, /Dialogue: 0,0:00:00\.00,0:00:00\.80,CaptionWide,,0,0,0,,جربت الخوذة؟/);
  const run = read("../lib/remix/captions.ts");
  assert.match(run, /for \(const font of CAPTION_FONTS\) await copyFile\(join\(FONTS_DIR, font\.file\), join\(dir, "fonts", font\.file\)\);/);
  assert.match(run, /burned = options\.burn && canBurnCaptions\(cues\);/);
  assert.ok(readFileSync(fileURLToPath(new URL("../lib/remix/fonts/DejaVuSans-Bold.ttf", import.meta.url))).length > 100_000, "the font ships");
  assert.match(read("../lib/remix/fonts/LICENSE_DEJAVU.txt"), /Bitstream Vera/);
});
