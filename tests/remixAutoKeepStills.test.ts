// The studio does the routine work: the analysis sets the role, Keep is
// pre-ticked from roles, and every image/video result gets its stills.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const { suggestedKeeps } = await import(new URL("../lib/remix/keepSuggestions.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const ref = (role: string, dna: object | null = {}, media = "image", dna_status = "ready") => ({ role, media_type: media, dna_status, dna });

test("keep suggestions follow roles, only where the analysis supports them", () => {
  assert.deepEqual(suggestedKeeps([ref("character", { identity: { face: "oval face" } })], "image"), ["character_identity", "face"]);
  assert.deepEqual(suggestedKeeps([ref("character", { identity: { face: "" } })], "image"), [], "no face found → no face keep");
  assert.deepEqual(suggestedKeeps([ref("product", { text_and_logos: ["ACME"] })], "video"), ["product", "logo"]);
  assert.deepEqual(suggestedKeeps([ref("product", { text_and_logos: [] })], "image"), ["product"], "no logo seen → no logo keep");
  assert.deepEqual(suggestedKeeps([ref("clothing"), ref("style"), ref("environment")], "image"), ["clothing", "style", "background"]);
  assert.deepEqual(suggestedKeeps([ref("motion", {}, "video")], "video"), []);
  assert.deepEqual(suggestedKeeps([ref("product", {}, "image", "pending")], "image"), [], "waits for analysis");
});

test("keep suggestions match the output type", () => {
  const music = ref("music", {}, "audio");
  const voice = ref("voice", {}, "audio");
  assert.deepEqual(suggestedKeeps([music, voice], "audio"), ["melody", "song_structure", "vocals"]);
  assert.deepEqual(suggestedKeeps([music, voice], "video"), [], "no audio keeps on a visual output");
  assert.deepEqual(suggestedKeeps([ref("product")], "audio"), [], "no visual keeps on an audio output");
});

test("intent panel pre-ticks once per reference and never removes a keep", () => {
  const s = read("../app/remix/studio/[projectId]/IntentPanel.tsx");
  assert.match(s, /import \{ suggestedKeeps \} from "@\/lib\/remix\/keepSuggestions"/);
  assert.match(s, /keepApplied\.current!\.has\(`\$\{r\.id\}:\$\{kind\}`\)/, "each reference once per output kind");
  assert.match(s, /new Set\(seed \? references\.flatMap/, "a pre-fill keeps its own choices");
  assert.match(s, /const missing = add\.filter\(\(k\) => !d\.keep\.includes\(k\)\)/, "only adds");
});

test("one drop area: the analysis picks each image's role; voice still asks for consent", () => {
  const s = read("../app/remix/studio/[projectId]/ReferenceStack.tsx");
  assert.match(s, /drop photos, videos or audio anywhere/);
  assert.doesNotMatch(s, /SLOTS|Add by type/, "no type tiles");
  // Audio uploads at once as music or sound; only speech the analysis heard asks, on its card, to keep it as a voice.
  assert.match(s, /await uploadOne\(file, file\.type\.startsWith\("audio\/"\) \? "music" : null\);/);
  assert.match(s, /\(ref\.dna as \{ kind\?: string \} \| null\)\?\.kind === "speech"/);
  assert.match(s, /\[\["self", "It's my voice"\], \["written_consent", "I have their written consent"\]\]/);
  assert.match(s, /body: \{ voiceConsent: consent, role: "voice" \}/, "the consent is the creator's own tap");
});

test("auto role: only an image nobody gave a role takes the analysis's role", async () => {
  const { autoRole } = await import(new URL("../lib/remix/projectRules.ts", import.meta.url).href);
  assert.equal(autoRole("other", "character"), "character");
  assert.equal(autoRole("other", "environment"), "environment");
  assert.equal(autoRole("product", "character"), undefined, "a role someone set is never overwritten");
  assert.equal(autoRole("other", "other"), undefined);
  assert.equal(autoRole("other", undefined), undefined);
  assert.equal(autoRole("other", "voice"), undefined, "never a sound role for an image");
  const { parseImageDna } = await import(new URL("../lib/remix/dnaSchema.ts", import.meta.url).href);
  assert.equal(parseImageDna({ best_use: "product" }).dna.best_use, "product");
  assert.equal(parseImageDna({ best_use: "nonsense" }).ok, true, "an unknown answer is dropped, not a failure");
  const dna = read("../lib/remix/dna.ts");
  assert.match(dna, /const role = autoRole\(ref\.role, parsed\.dna\.best_use\);\s*return await storeDna\(ref\.id, parsed\.dna, role\);/);
});

test("price is worked out by itself; Generate shows the exact price and is the approval", () => {
  const s = read("../app/remix/studio/[projectId]/IntentPanel.tsx");
  assert.doesNotMatch(s, /See price|Review plan/);
  assert.match(s, /const timer = setTimeout\(price, 900\);/);
  assert.match(s, /if \(latestKey\.current !== key\) return;/, "a price for an older plan is dropped");
  assert.match(s, /\x60Generate · \$\{plan\.estimate\.reservedCredits > plan\.estimate\.minimumCredits \? "up to " : ""\}\$\{plan\.estimate\.reservedCredits\} credits\x60/);
  assert.match(s, /onClick=\{generate\}/, "charging still happens only on the creator's click");
});

test("every image/video result gets free stills; a failure never fails the job", () => {
  const w = read("../lib/remix/worker.ts");
  const done = w.indexOf('status: "done"');
  const call = w.indexOf("await autoStills(job.owner_id, job.project_id, versionId)");
  assert.ok(call > done, "after the job is marked done and credits are settled");
  assert.match(w, /if \(versionId && outputKind !== "audio"\) \{\s*await autoStills/);
  const v = read("../lib/remix/variants.ts");
  const fn = v.slice(v.indexOf("export async function autoStills"), v.indexOf("async function extractStills"));
  assert.match(fn, /try \{\s*await extractStills\(userId, projectId, versionId\);\s*\} catch/);
  assert.doesNotMatch(fn, /credit/i, "no charge");
});

test("one combined bar on the left; Generate stays off until there is a prompt", () => {
  const page = read("../app/remix/studio/[projectId]/page.tsx");
  assert.match(page, /lg:grid-cols-\[320px_minmax\(0,1fr\)\]/, "two columns: elements and the canvas");
  const bar = page.slice(page.indexOf("<aside"), page.indexOf("</aside>"));
  assert.ok(bar.indexOf("<ReferenceStack") < bar.indexOf("<IntentPanel"), "references first, then the direction");
  assert.equal(page.match(/<aside/g)?.length, 1);
  const s = read("../app/remix/studio/[projectId]/IntentPanel.tsx");
  assert.match(s, /const hasPrompt = input\.instruction\.trim\(\)\.length >= 3;/);
  assert.match(s, /const canPrice = hasPrompt && /, "no price and no Generate without a prompt");
  assert.match(s, /\? "Describe what to make"/);
});

test("shape and length follow the references until the creator picks them", async () => {
  const { nearestAspect, autoVideoLength } = await import(new URL("../lib/remix/autoOutput.ts", import.meta.url).href);
  const video = ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"];
  assert.equal(nearestAspect(1920, 1080, video), "16:9");
  assert.equal(nearestAspect(1080, 1920, video), "9:16");
  assert.equal(nearestAspect(1000, 1010, video), "1:1");
  assert.equal(nearestAspect(0, 1080, video), null);
  assert.equal(autoVideoLength(17, [5, 10, 15]), 15, "a 17 s clip makes the longest offered length");
  assert.equal(autoVideoLength(17, [5, 10, 15, 20]), 20, "the whole clip fits: never cut");
  assert.equal(autoVideoLength(26, [5, 10, 15, 20, 25, 30]), 30, "a 26 s clip uses the 30 s length");
  assert.equal(autoVideoLength(10.04, [5, 10, 15]), 10, "a hair over is not a longer length");
  assert.equal(autoVideoLength(3, [5, 10, 15]), 5);
  assert.equal(autoVideoLength(0, [5, 10, 15]), null, "no reference video: the default stays");
  const s = read("../app/remix/studio/[projectId]/IntentPanel.tsx");
  assert.match(s, /setShapeChosen\(true\);/, "the creator's pick wins");
  assert.match(s, /setLengthChosen\(true\);/);
  assert.match(s, /\(d\) => d <= 15 \|\| \(offeredLengths\?\.\[out\.resolution\] \?\? \[\]\)\.includes\(d\)/, "only lengths with a price set");
});

test("prompt ideas come from the references' roles, at most three, never for an unread file", async () => {
  const { promptIdeas } = await import(new URL("../lib/remix/promptIdeas.ts", import.meta.url).href);
  const r = (role: string, media = "image", dna_status = "ready") => ({ role, media_type: media, dna_status });
  const swap = promptIdeas([r("character"), r("motion", "video")], "video");
  assert.match(swap[0], /^Replace the person in the video with the person from the photo/);
  assert.ok(promptIdeas([r("product")], "image")[0].includes("product"));
  assert.deepEqual(promptIdeas([r("character", "image", "analyzing")], "video"), [], "waits for the analysis");
  assert.ok(promptIdeas([r("character"), r("product"), r("clothing"), r("environment"), r("style")], "video").length <= 3);
  assert.match(promptIdeas([r("music", "audio")], "audio")[0], /same style and tempo/);
  const panel = read("../app/remix/studio/[projectId]/IntentPanel.tsx");
  assert.match(panel, /onClick=\{\(\) => \{\s*edit\(\{ instruction: idea \}\);/, "a tap fills the box; nothing is generated or charged");
});

test("the panel stays short: output in one line, rights remembered, tools and narration tucked away", () => {
  const panel = read("../app/remix/studio/[projectId]/IntentPanel.tsx");
  assert.match(panel, /aria-expanded=\{showOutput\}/);
  assert.match(panel, /\{showOutput && \(/, "type, shape and length open only to change them");
  assert.match(panel, /\{extra\}\s*<\/div>\s*<\/details>/, "extras live in More controls");
  const page = read("../app/remix/studio/[projectId]/page.tsx");
  assert.match(page, /extra=\{<NarrationBar /);
  const stack = read("../app/remix/studio/[projectId]/ReferenceStack.tsx");
  assert.match(stack, /const rightsKey = `kaizora_remix_rights_\$\{userId\}`;/, "remembered per account");
  assert.match(stack, /body: \{ storagePath: path, rightsConfirmed: true/, "every upload still sends the confirmation");
  assert.match(stack, /toolsFor === ref\.id && \(ref\.media_type === "audio" \|\| ref\.media_type === "video"\) && \(\s*<div className="px-2 pb-2">\s*<DubBar/);
});

test("tester fixes: low balance before the click, errors stay, picks survive a reload, plain wording", () => {
  const s = read("../app/remix/studio/[projectId]/IntentPanel.tsx");
  assert.match(s, /const short = plan !== null && balance !== null && Number\.isFinite\(balance\) && balance < need;/);
  assert.match(s, /disabled=\{starting \|\| busy \|\| short\}/, "Generate is off when the balance can't cover it");
  assert.match(s, /You have \{balance\} credits; this needs up to \{need\}\./);
  assert.match(s, /setStartError\(err instanceof Error \? err\.message : "Could not start generation\."\);/, "a refusal stays on screen");
  assert.match(s, /saveOutput\(projectId, \{ type: "video", duration: Number\(e\.target\.value\) \}\);/, "the length pick is remembered");
  assert.match(s, /\(seed \? \{\} : readSavedOutput\(projectId\)\)/, "a pre-fill keeps its own output");
  assert.doesNotMatch(s, /<span className="capitalize">\s*\{\[/, "no '15 S'");
  assert.match(s, /<Hint label="About this price and plan">/, "the split and notes sit behind the ⓘ; the price is on the button");
  assert.doesNotMatch(read("../app/remix/studio/[projectId]/CanvasView.tsx"), /analyse them/);
  assert.match(read("../app/remix/studio/[projectId]/StudioCredits.tsx"), /export function useCreditBalance\(userId: string\): number \| null/);
});

test("big videos are shrunk before upload without losing size, frame rate or sound; the original is the fallback", async () => {
  const c = await import(new URL("../lib/remix/videoCompress.ts", import.meta.url).href);
  assert.equal(c.worthCompressing(40 * 1024 * 1024, "video/quicktime"), true);
  assert.equal(c.worthCompressing(3 * 1024 * 1024, "video/mp4"), false, "small files upload as they are");
  assert.equal(c.worthCompressing(40 * 1024 * 1024, "image/png"), false, "only videos");
  assert.equal(c.keepCompressed(100, 70), true);
  assert.equal(c.keepCompressed(100, 90), false, "saves under 20%: the original is kept");
  const src = read("../lib/remix/videoCompress.ts");
  assert.doesNotMatch(src, /\bwidth:|\bheight:|frameRate:/, "never resizes or changes the frame rate");
  assert.match(src, /new Quality\("very-high"\)/);
  assert.match(src, /if \(!conversion\.isValid \|\| conversion\.discardedTracks\.length > 0\) return file;/, "never drops the sound");
  assert.match(src, /\} catch \{\s*return file;\s*\}/, "any failure uploads the original");
  const stack = read("../app/remix/studio/[projectId]/ReferenceStack.tsx");
  assert.ok(stack.indexOf("file = await compressVideo(picked") < stack.indexOf("const problem = await fileProblem(file);"), "limits are checked on the file that uploads");
  assert.match(read("../package.json"), /"mediabunny": "1\.61\.6"/, "exact version");
});

test("tester round 2: glass waiting screen, live balance, notes placed where they fit, prompt kept", () => {
  const card = read("../app/remix/studio/[projectId]/GeneratingCard.tsx");
  // 2026-11-07: plain solid colours replaced the frosted glass (user: "plain solid colors").
  assert.match(card, /bg-\[#151517\] border border-white\/10/, "solid card, thin border");
  assert.doesNotMatch(card, /backdrop-blur|gradient/, "no blur, no gradients");
  assert.match(card, /remix-shine/, "moving shine");
  assert.match(card, /motion-safe:\[animation:remix-shine/, "no animation for people who turn motion off");
  assert.doesNotMatch(card, /Images take about a minute/, "no wordy line on the waiting card");
  assert.match(read("../app/remix/studio/[projectId]/CanvasView.tsx"), /if \(running\) return <GeneratingCard job=\{job\} \/>;/);
  assert.match(read("../lib/remix/projects.ts"), /auto_retries_used, error, created_at"\)/, "the time so far survives a reload");
  const page = read("../app/remix/studio/[projectId]/page.tsx");
  assert.match(page, /setJob\(res\.job\);\s*\/\/[^\n]*\n\s*window\.dispatchEvent\(new Event\("credits-updated"\)\);/, "balance updates when a job ends");
  const panel = read("../app/remix/studio/[projectId]/IntentPanel.tsx");
  assert.match(panel, /onJobStarted\(res\.job\);\s*\/\/[^\n]*\n\s*window\.dispatchEvent\(new Event\("credits-updated"\)\);/, "and when it starts");
  assert.match(panel, /saveOutput\(projectId, \{ instruction: e\.target\.value \}\);/, "the unsent prompt survives a reload");
  assert.match(panel, /shapePending \? "shape from your file…"/, "no 16:9 flash before the file's shape is known");
  const hint = read("../app/remix/studio/[projectId]/Hint.tsx");
  assert.match(hint, /const preferAbove = r\.top > window\.innerHeight \/ 2;/);
  assert.match(hint, /maxHeight: below/, "never taller than the room: it scrolls");
  const canvas = read("../app/remix/studio/[projectId]/CanvasView.tsx");
  assert.ok(canvas.indexOf('<Hint label="About these ratings">') < canvas.indexOf('aria-label="What you asked to keep"'), "the ratings note sits with the ratings");
});

test("result canvas: big preview, tools in one tab row, free shapes and frames made automatically", () => {
  const canvas = read("../app/remix/studio/[projectId]/CanvasView.tsx");
  assert.match(canvas, /media\(output, "Remix result", "max-w-full max-h-full object-contain rounded-3xl/, "the result fills the canvas");
  assert.match(canvas, /grid grid-cols-1 sm:grid-cols-2 gap-4 w-full h-full min-h-0/, "side by side uses the full height");
  assert.match(canvas, /role="tablist" aria-label="Tools for this result"/);
  assert.match(canvas, /shrink-0 lg:max-h-\[38%\] overflow-y-auto/, "the details never squeeze the preview, and stay above the floating bar");
  for (const label of ["Other shapes", "Upscale", "Captions", "Dub", "Stems"]) assert.ok(canvas.includes(`label: "${label}"`), label);
  const w = read("../lib/remix/worker.ts");
  assert.match(w, /await autoStills\(job\.owner_id, job\.project_id, versionId\);\s*await autoShapes\(job\.owner_id, job\.project_id, versionId\);/);
  const v = read("../lib/remix/variants.ts");
  const fn = v.slice(v.indexOf("export async function autoShapes"), v.indexOf("async function cropVersion"));
  assert.doesNotMatch(fn, /credit/i, "shapes are free");
  assert.match(fn, /catch \(error\)/, "a failed shape never fails the job");
  // Tools that can be priced stay one tap each (price approval), never automatic.
  assert.doesNotMatch(w, /createUpscale|createCaptions|createDub/);
  const shapes = read("../app/remix/studio/[projectId]/VariantsBar.tsx");
  assert.match(shapes, /<video src=\{made\.url\} muted playsInline preload="metadata"/, "previews, not just buttons");
  assert.match(read("../app/remix/studio/[projectId]/StillsBar.tsx"), /<img src=\{s\.url\} alt="" className="h-full w-auto object-contain" \/>/);
});

test("versions are named from the prompt; older results fill in their free shapes and frames by themselves", async () => {
  const { autoVersionLabel } = await import(new URL("../lib/remix/versionLabel.ts", import.meta.url).href);
  assert.equal(autoVersionLabel("swap the video face with the image upload guy. make sure to keep face consistant"), "Swap the video face with the image upload guy");
  assert.equal(autoVersionLabel(""), null);
  const long = autoVersionLabel("Replace the person in the video with the person from the photo, keeping their face exactly the same");
  assert.ok(long.endsWith("…") && long.length <= 49, long);
  assert.match(read("../lib/remix/worker.ts"), /label: campaignVersionLabel\(blueprint\.campaign\) \?\? autoVersionLabel\(blueprint\.instruction\),/);
  assert.match(read("../app/remix/studio/[projectId]/CanvasView.tsx"), /\(detail\.version\.label \|\| autoVersionLabel\(detail\.refineInput\?\.instruction\) \|\| ""\)\.replace\(\/\^FORMAT:\\s\*\/i, ""\)\.trim\(\) \|\| "Name this version"/);
  const shapes = read("../app/remix/studio/[projectId]/VariantsBar.tsx");
  assert.match(shapes, /if \(polls >= AUTO_FILL_AFTER\) void fill\(missingNow\);/);
  const stills = read("../app/remix/studio/[projectId]/StillsBar.tsx");
  assert.match(stills, /\/\/ Still none: make them now, quietly/);
  const timeline = read("../app/remix/studio/[projectId]/MediaTimeline.tsx");
  assert.ok(timeline.indexOf('<Hint label="About the yellow marks">') < timeline.indexOf('<div className="relative flex-1 h-8">'), "the note sits with the time");
});
