// Charles 2026-11-18 testing round: the agent's "could not answer" on a fix, the studio voice shown
// 1,000 times too dear on AI Costs, Premium charged when Kling made the video, and audio-video sync
// that was neither caught nor fixable.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const chat = await import(new URL("../lib/remix/agentChatRules.ts", import.meta.url).href);
const billing = await import(new URL("../lib/remix/billingRules.ts", import.meta.url).href);
const voice = await import(new URL("../lib/remix/voiceRules.ts", import.meta.url).href);
const lip = await import(new URL("../lib/remix/lipSyncRules.ts", import.meta.url).href);
const checks = await import(new URL("../lib/remix/checkRules.ts", import.meta.url).href);
const agent = await import(new URL("../lib/remix/studioAgentRules.ts", import.meta.url).href);
const outputs = await import(new URL("../lib/remix/toolOutputRules.ts", import.meta.url).href);
const margin = await import(new URL("../lib/remix/marginRules.ts", import.meta.url).href);

test("'… fix it' is a request: a slow first answer plans it instead of 'could not answer'", () => {
  assert.equal(chat.isMakeRequest("There is a audio-video synchronization issue with this clip fix it."), true);
  assert.equal(chat.isMakeRequest("the lips are out of sync, resync them"), true);
  assert.equal(chat.isMakeRequest("Is the sound out of sync?"), false, "a question never starts paid work");
  assert.equal(chat.isMakeRequest("why is the audio off"), false);
});

test("the studio voice is logged at its real price, and the old rows are corrected", () => {
  const src = read("../lib/remix/studioVoice.ts");
  assert.match(src, /logFalUsage\(STUDIO_VOICE_MODEL, \{ user_id: o\.userId, feature: "remix_studio_voice", cost_usd: costUsd \}\)/);
  assert.doesNotMatch(src, /units: cast\.performance\.length/, "characters are not thousands of characters");
  // 41 voices of ~149 characters: about $0.61, not $610.50.
  assert.equal(Math.round(41 * voice.studioVoiceCostUsd(149) * 100) / 100, 0.61);
  const sql = read("../supabase/migrations/20261126_studio_voice_cost_fix.sql");
  assert.match(sql, /set cost_usd = round\(\(cost_usd \/ 1000\)::numeric, 6\)/);
  assert.match(sql, /feature = 'remix_studio_voice'[\s\S]*cost_usd >= 1;/, "only the inflated rows, so running it twice changes nothing more");
});

test("a Premium video Kling made because Seedance refused the face is charged the Standard price", () => {
  assert.equal(billing.fallbackCreditsToKeep(165, 105), 105, "15 s at 720p: 165 → 105");
  assert.equal(billing.fallbackCreditsToKeep(165, null), 165, "no Standard price: unchanged");
  assert.equal(billing.fallbackCreditsToKeep(165, 0), 165, "an unpriced row never makes it free");
  assert.equal(billing.fallbackCreditsToKeep(100, 105), 100, "never more than was kept");
  const worker = read("../lib/remix/worker.ts");
  assert.match(worker, /if \(r\.model === KLING_REFERENCE_ENDPOINT && r\.fallbackFrom\?\.includes\(KLING_LIKENESS_FALLBACK\)\) madeOnKling \+= 1;/);
  assert.match(worker, /const atStandard = generated > 0 && madeOnKling === generated;/);
  assert.match(worker, /await settleCreditReservationPartial\(job\.credit_reservation_id, keep\);/);
  assert.match(worker, /so you paid the Standard price/, "the creator is told");
  assert.match(read("../lib/remix/falVideoGenerator.ts"), /fallbackFrom: \[KLING_LIKENESS_FALLBACK\]/);
});

test("lip sync: priced per whole second, 40%+ margin, the video's own sound", () => {
  assert.equal(lip.LIP_SYNC_MODEL, "fal-ai/sync-lipsync/v2/pro");
  assert.equal(lip.lipSyncCredits(2, 14.7), 30, "14.7 s = 15 s × 2");
  assert.equal(lip.lipSyncCredits(2, 10), 20);
  assert.deepEqual(lip.buildLipSyncInput("https://a/v.mp4", "https://a/s.mp3"), { video_url: "https://a/v.mp4", audio_url: "https://a/s.mp3", sync_mode: "cut_off" });
  assert.deepEqual(lip.parseLipSyncOutput({ video: { url: "https://x/y.mp4" } }), { ok: true, url: "https://x/y.mp4" });
  assert.equal(lip.parseLipSyncOutput({ video: {} }).ok, false);
  const row = margin.REMIX_PRICE_LIST.find((r: { action: string }) => r.action === lip.LIP_SYNC_ACTION_KEY);
  assert.ok(row && margin.marginAt(row.credits, row.worstUsd) >= margin.MARGIN_FLOOR);
  const src = read("../lib/remix/lipSync.ts");
  assert.match(src, /const cost = lipSyncCredits\(await getActionCost\(LIP_SYNC_ACTION_KEY\), seconds\);/, "charged on the measured length");
  assert.match(src, /credits: lipSyncCredits\(await getActionCost\(LIP_SYNC_ACTION_KEY\), seconds\)/, "priced on the same measured length");
  assert.match(src, /await refundCreditReservation\(reservation\.reservationId, "remix lip sync failed"\);/);
  assert.match(src, /addProjectToolVersion\(/, "an uploaded clip's fix opens as a version");
});

test("the agent fixes sync with lip sync, on the result or the uploaded clip, never a new take", () => {
  assert.ok(agent.PAID_TOOLS.includes("lip_sync"));
  const prompt = agent.buildStudioAgentSystemPrompt();
  assert.match(prompt, /call price_tool with tool=lip_sync AT ONCE/);
  assert.match(prompt, /Never make the video again for this/);
  assert.match(read("../lib/remix/agentActions.ts"), /lip_sync: agentLipSync,/);
  const chatSrc = read("../lib/remix/agentChat.ts");
  assert.match(chatSrc, /const refMedia = tool === "lip_sync" \? "video" : "audio";/);
  assert.match(chatSrc, /if \(clips\.length === 1\) ref = clips\[0\];/);
  assert.deepEqual(outputs.toolOutputFor("lip_sync", { url: "https://x/l.mp4", version_id: "v1" }), { label: "Lip sync fixed", url: "https://x/l.mp4", media: "video", fileName: "kaizora-lip-sync.mp4", versionId: "v1" });
});

test("lip sync is checked by watching the video with its sound, edits and laid tracks included", () => {
  assert.equal(checks.SYNC_ELEMENT, "lip_sync");
  const p = checks.buildLipSyncCheckPrompt();
  assert.match(p, /Watch this video WITH its sound/);
  assert.match(p, /"not_visible" = nobody speaks on screen/);
  const c = read("../lib/remix/consistency.ts");
  assert.match(c, /const syncCheck = isVideo && outputVideo && \(input\.blueprint\.output as \{ audio\?: boolean \}\)\.audio !== false \? checkLipSync\(outputVideo, threshold\) : null;/);
  assert.match(c, /if \(syncCheck\) results = \{ \.\.\.results, \.\.\.\(await syncCheck\) \};/);
  assert.match(c, /const fps = syncCheckFps\(await probeDurationSeconds\(copy\)\.catch\(\(\) => null\)\);/);
  assert.match(c, /videoMetadata: \{ fps \}/);
  assert.match(c, /return ask\(false\);/, "a model that takes no frame rate is asked at its default");
});

test("leaving the studio and coming back keeps the project and the conversation", () => {
  const page = read("../app/remix/studio/[projectId]/page.tsx");
  assert.match(page, /const resume = search\.get\("resume"\) \? lastProject\(userId\) : null;/);
  assert.match(page, /window\.localStorage\.setItem\(LAST_PROJECT_KEY, JSON\.stringify\(\{ id: p\.id, userId, at: Date\.now\(\) \}\)\)/);
  assert.match(page, /router\.replace\("\/remix\/studio\/new"\);/, "a deleted last project opens a fresh one, not an error");
  const chatUi = read("../app/remix/studio/[projectId]/AgentChat.tsx");
  assert.match(chatUi, /const chatKey = `\$\{CHAT_KEY_PREFIX\}\$\{projectId\}`;/, "kept per project");
  assert.match(chatUi, /messages: messages\.slice\(-MAX_SAVED_MESSAGES\)/);
  assert.match(chatUi, /const unanswered = msgs\[msgs\.length - 1\]\?\.role === "user";/, "an answer lost by leaving is said, not silent");
});

test("the admin side panel scrolls by itself, so every link below Activity can be reached", () => {
  // 2026-11-21: the admin links are the site side panel's Admin group (adminNav.ts), whose list scrolls on its own.
  const panel = read("../app/components/kaizora/SidePanel.tsx");
  assert.match(panel, /className="flex-1 overflow-y-auto px-2 pb-3 space-y-3" data-lenis-prevent/);
  const nav = read("../app/components/adminNav.ts");
  for (const href of ["/superadmin/activity", "/superadmin/moderation", "/superadmin/dmca", "/superadmin/community"]) assert.ok(nav.includes(`href: "${href}"`), href);
});
