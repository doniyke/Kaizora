// Charles's 2026-11-19 test round: one hand-off = one video, every fidelity score on a clip edit, the
// Decision Layer catches bad lip sync and the studio repairs it, the results screen in the new look,
// and deleting the last version clears the canvas.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const rules = await import(new URL("../lib/remix/agentChatRules.ts", import.meta.url).href);
const checks = await import(new URL("../lib/remix/checkRules.ts", import.meta.url).href);
const lip = await import(new URL("../lib/decisionLayerLipSyncRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("a Decision Layer hand-off makes one video, never one per ad type its brief names", () => {
  const brief = "FORMAT: Vertical 9:16 UGC product review video, 15 s.\nSOURCES OF TRUTH: …\nSHOTS: a testimonial to camera";
  assert.equal(rules.isHandOffMessage("decision_layer", brief, `${brief}  `), true, "the message it arrived with");
  assert.equal(rules.isHandOffMessage("decision_layer", null, rules.HAND_OFF_AUTO_FIX), true, "or the plain fix request");
  assert.equal(rules.isHandOffMessage("decision_layer", brief, "make a UGC ad and a testimonial ad"), false, "the creator's own later ask");
  assert.equal(rules.isHandOffMessage("upload", brief, brief), false);
  const chat = read("../lib/remix/agentChat.ts");
  assert.match(chat, /const most = this\.oneVideo \|\| isFullBrief\(words\) \? 1 : CAMPAIGN_MAX_VARIANTS;/, "a full brief is one video");
  assert.match(chat, /tools\.oneVideo = isHandOffMessage\(project\.source, project\.initial_instruction, lastUser\);/);
});

test("an edited clip is rated on the person, product, logo, place and light it shows", () => {
  const dna = { characters: ["woman, short dark hair"], objects: ["silver helmet"], text_and_logos: ["HELIX"] };
  assert.deepEqual(checks.clipKeeps(dna, [], [], []), ["character_identity", "face", "clothing", "product", "logo", "background", "lighting"]);
  assert.deepEqual(checks.clipKeeps({}, [], [], []), ["background", "lighting"], "nobody and nothing in it: the scene only");
  assert.deepEqual(checks.clipKeeps(dna, ["background"], ["location", "clothing"], []), ["character_identity", "face", "product", "logo", "lighting"], "kept or changed on purpose: not added");
  assert.deepEqual(checks.clipKeeps(dna, [], [], ["character_identity", "face"]), ["product", "logo", "background", "lighting"], "a person put in from a photo is checked against the photo");
  assert.deepEqual(checks.clipKeeps(dna, [], ["time_of_day"], ["product"]), ["character_identity", "face", "clothing"]);
  const c = read("../lib/remix/consistency.ts");
  assert.match(c, /const clipExtra = editRef \? clipKeeps\(editRef\.dna, elements, Object\.keys\(input\.blueprint\.modify \|\| \{\}\), checkable\) : \[\];/);
  assert.match(c, /r\.verdict !== "not_evaluated" \|\| !extra\.includes\(e as KeepElement\)/, "only what the checker could see is shown");
  assert.ok(checks.EDIT_REQUEST_CHARS >= 1500, "the check reads the change past a brief's first lines");
});

test("the Decision Layer rates lip sync and makes a weak one the first fix", () => {
  assert.equal(lip.lipSyncFinding({}), null);
  assert.equal(lip.lipSyncFinding({ lipSync: { score: "50" } }), null);
  assert.deepEqual(lip.lipSyncFinding({ lipSync: { score: 49.6, weak: true, reason: " voice runs ahead " } }), { score: 50, weak: true, reason: "voice runs ahead" });

  const base = { decision: "yes", title: "Ready to List", exactEdits: [{ edit: "Add captions", why: "", effort: "Quick" }], contentCritique: { strengths: ["Clear"], weaknesses: [] }, nextSteps: ["List it"] };
  const weak = lip.withLipSync(base, { score: 50, weak: true, reason: "the voice is ahead of the lips" });
  assert.equal(weak.decision, "not-yet", "never ready to list while the lips are off");
  assert.match(weak.exactEdits[0].edit, /^Fix the lip sync/);
  assert.equal(weak.exactEdits[1].edit, "Add captions");
  assert.match(weak.contentCritique.weaknesses[0], /lip sync 50\/100/);
  assert.equal(weak.nextSteps[0], "Fix the lip sync in the Remix Studio");
  const fine = lip.withLipSync(base, { score: 97, weak: false, reason: "" });
  assert.equal(fine.decision, "yes");
  assert.deepEqual(fine.exactEdits, base.exactEdits);
  assert.equal(fine.lipSync.score, 97, "the rating is still shown");
  assert.equal(lip.withLipSync(base, null), base);

  const route = read("../app/api/decision-layer-video/evaluate/route.ts");
  assert.match(route, /audioData\.hasAudio \? rateLipSync\(videoBuffer\)\.catch\(\(\) => null\) : Promise\.resolve\(null\)/, "watched with its sound, never failing the analysis");
  assert.match(route, /const evaluation = withLipSync\(\{/);
});

// 2026-11-22: the whole plan goes, the lips one item in it (Charles: "we have to fix the entire video").
test("a hand-off whose lips are off carries the whole plan, the lips one of its fixes", () => {
  const req = rules.handOffRequest("Plan", "a prompt", "FORMAT: …", { score: 50, weak: true, reason: "the voice runs ahead of the lips" });
  assert.equal(rules.isLipSyncHandOff(req), false, "not a lip-sync-only repair any more");
  assert.match(req, /^Fix this following the Decision Layer plan below\./);
  assert.match(req, /\n\nPlan\n\nLIP SYNC: the Decision Layer found the voice and the lips out of sync \(lip sync 50\/100\)\. the voice runs ahead of the lips\. In the fixed video every spoken word must match the mouth/);
  assert.doesNotMatch(rules.handOffRequest("Plan", null, null, { score: 95, weak: false, reason: "" }), /LIP SYNC/, "in sync: the plan as before");
  const chat = read("../lib/remix/agentChat.ts");
  assert.match(chat, /const syncFirst = isHandOffMessage\(project\.source, project\.initial_instruction, lastUser\) && isLipSyncHandOff\(lastUser\);/);
  assert.match(read("../lib/remix/projects.ts"), /lipSyncFinding\(dl\.evaluation\)/);
});

test("results and the analysis show in the new look; deleting the last version clears the canvas", () => {
  const page = read("../app/decision-layer/page.tsx");
  assert.match(page, /if \(isAnalyzing && !evaluation\) \{[\s\S]{0,200}<DecisionProgress /);
  assert.match(page, /if \(evaluation\) \{[\s\S]{0,200}<DecisionResults/);
  assert.doesNotMatch(page, /showEvalAfterThis|Readiness Radar/, "the old results are gone, not just hidden");
  const results = read("../app/decision-layer/DecisionResults.tsx");
  assert.match(results, /id: "create_remix_plan"/);
  assert.match(results, /id: "open_remix_studio"/);
  assert.match(results, /e\.lipSync && \(/);

  const studio = read("../app/remix/studio/[projectId]/page.tsx");
  assert.match(studio, /setSelectedVersion\(next\);[\s\S]{0,400}if \(!next\) setDetail\(null\);/);
});
