// Charles's points of 2026-11-12: the length written in the request, outfits worn in new videos,
// versions with a bin and a page, elements editable from each tab, a character from a clip,
// how elements are counted, an ad type applied to the open result, a cleaner side panel.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const auto = await import(new URL("../lib/remix/autoOutput.ts", import.meta.url).href);
const agent = await import(new URL("../lib/remix/studioAgentRules.ts", import.meta.url).href);
const edit = await import(new URL("../lib/remix/videoEditRules.ts", import.meta.url).href);
const bp = await import(new URL("../lib/remix/blueprintRules.ts", import.meta.url).href);
const ad = await import(new URL("../lib/remix/adFormatRules.ts", import.meta.url).href);
const STUDIO = "../app/remix/studio/[projectId]/";

test("the length written in the request is used ('It's still default to 5 secs')", () => {
  const offered = [5, 10, 15, 20, 25, 30];
  assert.equal(auto.lengthInText("Create a 10-second, realistic handheld UGC ad", offered), 10);
  assert.equal(auto.lengthInText("make it 20 seconds long", offered), 20);
  assert.equal(auto.lengthInText("a 30s ad", offered), 30);
  assert.equal(auto.lengthInText("15 sec reel", offered), 15);
  assert.equal(auto.lengthInText("a 12-second ad", offered), null, "only lengths on offer");
  assert.equal(auto.lengthInText("a 25-second ad", [5, 10, 15]), null, "not priced yet");
  assert.equal(auto.lengthInText("the 2 sneakers", offered), null);

  const refs = [{ role: "character", media_type: "image", dna_status: "ready", dna: {} }];
  const ctx = { refs, mainShape: null, offeredLengths: { "480p": offered, "720p": offered, "1080p": offered }, quality: "budget" as const };
  const plan = (args: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    agent.buildPlanInput({ output_type: "video", ...args }, { ...ctx, ...extra }).output as { duration: number; resolution: string; quality?: string };
  assert.equal(plan({ instruction: "Create a 10-second, realistic handheld UGC ad" }).duration, 10);
  assert.equal(plan({ instruction: "A 10-second ad", duration_seconds: 15 }).duration, 15, "a length the agent passed wins");
  assert.equal(plan({ instruction: "A 10-second ad" }, { prefs: { duration: 20 } }).duration, 20, "the Length chip wins");
  assert.equal(plan({ instruction: "A 10-second ad" }, { base: { output: { type: "video", duration: 5 } } }).duration, 10, "an old version's 5 s doesn't override the request");
  // 20 and 30 s on Budget: offered and kept.
  assert.equal(plan({ instruction: "a 30 second ad" }).duration, 30);

  const panel = read(`${STUDIO}IntentPanel.tsx`);
  assert.match(panel, /const said = !lengthPicked && out\.sound !== "original" \? lengthInText\(typed\.instruction, offered\) : null;/);
  assert.match(panel, /setLengthPicked\(true\);/, "only a pick made here by hand overrides the request");
});

test("a new video with outfit photos dresses the person first ('on one shot she wore the clothes, on another she didn't')", () => {
  const r = (id: string, role: string, media: string, position: number) => ({ id, role, media, position, url: `https://x/${id}` });
  const character = r("c", "character", "image", 0);
  const outfitA = r("o1", "clothing", "image", 1);
  const outfitB = r("o2", "clothing", "image", 2);
  const product = r("p", "product", "image", 3);
  const clip = r("v", "motion", "video", 4);

  assert.equal(edit.dressCast([character, product]), null, "no outfit: nothing to do");
  assert.equal(edit.dressCast([outfitA, product]), null, "no person: nothing to do");
  assert.deepEqual(edit.dressCast([character, outfitA, outfitB, clip]), { person: character, clip: null, outfits: [outfitA, outfitB] });
  assert.deepEqual(edit.dressCast([clip, outfitA]), { person: null, clip, outfits: [outfitA] }, "the person in the clip");

  const dressed = edit.withDressedPerson([character, outfitA, outfitB, product, clip], { person: character, outfits: [outfitA, outfitB] }, "https://x/dressed");
  assert.deepEqual(dressed.map((x: { id: string; url: string }) => [x.id, x.url]), [["c", "https://x/dressed"], ["p", "https://x/p"], ["v", "https://x/v"]]);
  const fromClip = edit.withDressedPerson([outfitA, product, clip], { person: null, outfits: [outfitA] }, "https://x/dressed");
  assert.deepEqual(fromClip.map((x: { id: string; role: string }) => [x.id, x.role]), [["o1-dressed", "character"], ["p", "product"], ["v", "motion"]]);

  assert.match(edit.dressPrompt(1, true), /^Image 1 is a frame from a video: the person is the main person in it\./);
  const gen = read("../lib/remix/falVideoGenerator.ts");
  assert.match(gen, /references = await dressForNewVideo\(request\.userId, references, call\);/);
  assert.match(gen, /extractVideoFrames\(await fetchBuffer\(cast\.clip\.url\), \[0\.3\]\)/);
});

test("how elements are counted, said plainly", () => {
  const msg = bp.videoLimitMessage({ images: 11, videos: 1, audios: 0, total: 12 });
  assert.match(msg, /^This video has 11 pictures, 1 clips and 0 sounds\. A video can use up to 9 pictures, 3 clips and 3 sounds \(12 in all\); every picture counts, including each angle of a character, product or outfit\. Remove 2 pictures from this ad/);
  assert.match(bp.videoLimitMessage({ images: 9, videos: 3, audios: 1, total: 13 }), /Remove 1 file from this ad/);
  assert.match(read(`${STUDIO}ElementsLibrary.tsx`), /a video uses up to \{VIDEO_REFERENCE_LIMITS\.images\} pictures/);
});

test("versions: a bin, scrolling, and a page with all of them", () => {
  const list = read(`${STUDIO}VersionList.tsx`);
  assert.match(list, /data-lenis-prevent/, "the strip scrolls with the wheel");
  assert.match(list, /aria-label=\{`Delete version \$\{node\.number\}`\}/);
  assert.match(list, /All versions/);
  assert.match(read("../app/api/remix/projects/[id]/versions/[versionId]/route.ts"), /export async function DELETE/);
  assert.match(read("../lib/remix/versions.ts"), /export async function deleteVersion\(userId: string, projectId: string, versionId: string\)/);
  assert.match(read(`${STUDIO}page.tsx`), /onDeleted=\{async \(id\) => \{/);
});

test("each element tab shows that kind in this ad, to edit or save; a character can be made from a clip", () => {
  const lib = read(`${STUDIO}ElementsLibrary.tsx`);
  assert.match(lib, /\{tab !== "all" && \(\s*<AdElementsOfKind kind=\{tab\}/);
  assert.match(lib, /<Pencil className="w-3\.5 h-3\.5" aria-hidden \/> Edit/);
  assert.match(lib, /Character from clip/);
  // Charles 2026-11-12 (2): "This is just the motion sheet ... generate all the character angles from the clip."
  assert.match(lib, /onClick=\{\(\) => \{ setFromClip\(clip\.id\); setCreating\("character"\); \}\}/, "the card opens the 4-angle builder, not the motion sheet");
  assert.match(lib, /clipRef \? "Character from clip"/);
  assert.match(lib, /Make character from clip/);
});

test("an ad type turns the open result into that ad ('convert whatever I'm working on to UGC')", () => {
  const ugc = "A 10-second UGC ad with my characters and products";
  const unbox = "A 10-second Unboxing ad with my characters and products";
  assert.equal(ad.adShortcutText("", ugc, true), "Turn the selected version into a UGC ad, keeping the same people, product and message.");
  assert.equal(ad.adShortcutText(ad.adShortcutText("", ugc, true), unbox, true), "Turn the selected version into an Unboxing ad, keeping the same people, product and message.", "another type swaps");
  assert.equal(ad.adShortcutText("", "Make all 6 ad types from my characters and products", true), "Turn the selected version into all 6 ad types, keeping the same people, product and message.");
  assert.equal(ad.adShortcutText("she lifts weights", ugc, true), "A 10-second UGC ad: she lifts weights", "typed words are still kept");
  assert.equal(ad.adShortcutText("", ugc), ugc, "no result: as before");
  assert.deepEqual(ad.detectAdFormats(ad.adShortcutText("", ugc, true)), ["ugc"]);
  const prompt = read(`${STUDIO}AgentPrompt.tsx`);
  assert.match(prompt, /<AdChips onPick=\{pickAd\} compact=\{hasResult\} \/>/);
  assert.match(prompt, /adShortcutText\(current, shortcut, hasResult\)/);
  assert.match(agent.buildStudioAgentSystemPrompt(), /"Turn the selected version into a UGC ad" \(or any ad type\): call plan_remix with revise_selected=true and that ad_formats/);
});

test("the side panel no longer repeats the navbar's credits and Back to Kaizora", () => {
  const nav = read(`${STUDIO}StudioNav.tsx`);
  assert.doesNotMatch(nav, /Back to Kaizora/);
  assert.doesNotMatch(nav, /useCreditBalance/);
});

test("a character (or any element) can be deleted: always-visible bin, and removal from the ad ('I couldn't delete it')", () => {
  const lib = read(`${STUDIO}ElementsLibrary.tsx`);
  assert.doesNotMatch(lib, /lg:opacity-0 lg:group-hover:opacity-100 focus:opacity-100 transition-opacity"\n?\s*>\s*<Trash2 className="w-3\.5 h-3\.5" \/>/, "the library bin is not hidden until hover");
  assert.match(lib, /title="Delete from your library"/);
  assert.match(lib, /aria-label=\{`Remove \$\{dna\?\.name \|\| spec\.label\} from this ad`\}/);
  assert.match(lib, /for \(const r of group\) await remixFetch\(`\/api\/remix\/projects\/\$\{projectId\}\/references\/\$\{r\.id\}`, \{ method: "DELETE" \}\);/);
});

test("the canvas is never stuck behind the agent's thread ('trouble getting back to the canvas'); hints are readable", () => {
  const chat = read(`${STUDIO}AgentChat.tsx`);
  assert.match(chat, /Show canvas <ChevronDown/);
  assert.match(chat, /setOpen\(job\.status !== "done"\);/, "a finished result is shown, the thread folds");
  assert.match(chat, /window\.addEventListener\(AGENT_HIDE_EVENT, hide\)/);
  assert.match(read(`${STUDIO}page.tsx`), /onPointerDown=\{\(\) => window\.dispatchEvent\(new Event\(AGENT_HIDE_EVENT\)\)\}/);
  assert.match(read(`${STUDIO}Hint.tsx`), /bg-\[#242428\] border border-white\/20/, "the hint stands out from the panel under it");
});
