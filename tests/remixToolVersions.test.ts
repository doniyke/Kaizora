// Charles 2026-11-16: "I can watch the created version here but it doesn't became a version in the
// canvas", and, started from the quick buttons under a result, "I didn't know something had came
// back" (the agent said it was "in the result's tabs"). Captions burned in, an upscale, a result's dub
// or cleaned voice is now a new version under the result, opened at once like a generation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const D = "app/remix/studio/[projectId]/";
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const rules = await import(new URL("../lib/remix/toolOutputRules.ts", import.meta.url).href);

test("what a tool made, read from its result: with the version it was added as", () => {
  const files = [{ file: "captions.srt", url: "https://x/a.srt" }, { file: "captioned.mp4", url: "https://x/c.mp4" }];
  assert.deepEqual(rules.toolOutputFor("captions", { files, version_id: "v2" }), {
    label: "Video with captions", url: "https://x/c.mp4", media: "video", fileName: "kaizora-captioned.mp4", versionId: "v2",
  });
  assert.equal(rules.toolOutputFor("captions", { files: files.slice(0, 1) }), null, "caption files only: nothing to show");
  assert.equal(rules.toolOutputFor("upscale", { upscale: { url: "https://x/u.mp4?t=1", file: "4k.mp4" } }).media, "video");
  assert.equal(rules.toolOutputFor("upscale", { upscale: { url: "https://x/u.png", file: "2x.png" }, version_id: "v3" }).versionId, "v3");
  assert.equal(rules.toolOutputFor("voice_clean", { url: "https://x/v.mp3" }).versionId, undefined, "a track's cleaned voice stays with the track");
  assert.equal(rules.toolOutputFor("stems", { stems: [{ stem: "drums", url: "d" }, { stem: "vocals", url: "v" }] }).label, "Vocals (stem)");
  assert.equal(rules.toolOutputFor("narration", { reference: { preview_url: "n" } }).url, "n");
  assert.equal(rules.toolOutputFor("nope", {}), null);
});

test("the new version: a copy of the file under the result, the owner's only, never failing the tool", () => {
  const src = read("lib/remix/toolVersions.ts");
  assert.match(src, /if \(!source \|\| source\.owner_id !== input\.ownerId\) return null;/);
  assert.match(src, /const path = `\$\{input\.ownerId\}\/tool-versions\/\$\{randomUUID\(\)\}\.\$\{ext\}`;/, "its own file: removing the version never removes the tool's");
  assert.match(src, /parent_version_id: source\.id,\s+blueprint_id: source\.blueprint_id,/);
  assert.match(src, /validation: source\.media_type === input\.mediaType \? \(source\.validation \?\? \{\}\) : \{\},/, "same kind keeps the checks");
  assert.match(src, /await supabaseAdmin\.storage\.from\(REMIX_OUTPUTS_BUCKET\)\.remove\(\[path\]\)/, "no orphan file when the row fails");
  assert.match(src, /\} catch \(error\) \{\s+console\.error\("\[remix\/tool-versions\] could not add the version"[\s\S]+?return null;/);
});

test("each tool adds its version once it has made something new, and returns its id", () => {
  // Only a copy drawn in this run becomes a version (Arabic etc. are drawn; scripts no bundled font has get files only).
  assert.match(read("lib/remix/captions.ts"), /const drawn = burned \? stored\.find\(\(f\) => f\.file === "captioned\.mp4"\) : undefined;\s+const version_id = drawn \? await addToolVersion\(\{[^}]+mediaType: "video", label: "With captions" \}\) : null;/);
  assert.match(read("lib/remix/captions.ts"), /return \{ files, version_id,/);
  assert.match(read("lib/remix/upscale.ts"), /const version_id = await addToolVersion\(\{ ownerId: v\.owner_id, sourceVersionId: v\.id, url: made\.url,[^}]+\}\);\s+return \{ upscale: made, version_id,/);
  assert.match(read("lib/remix/dubbing.ts"), /const version_id = made && v\.noun === "result" \? await addToolVersion\(\{[^}]+label: `\$\{languageName\} dub` \}\) : null;\s+return \{ dubs, version_id,/);
  assert.match(read("lib/remix/voiceCleanup.ts"), /const version_id = url && v\.noun === "result" \? await addToolVersion\(\{[^}]+label: "Clean voice" \}\) : null;\s+return \{ url, version_id,/);
});

test("the studio opens it: the page reloads the versions and selects the new one", () => {
  const kit = read(`${D}ToolKit.tsx`);
  assert.match(kit, /if \(versionId\) window\.dispatchEvent\(new CustomEvent<string>\(SELECT_VERSION_EVENT, \{ detail: versionId \}\)\);\s+else if \(output\) showOnCanvas\(output\);/);
  const page = read(`${D}page.tsx`);
  assert.match(page, /void loadVersions\(\)\s+\.then\(\(\) => setSelectedVersion\(id\)\)/);
  assert.match(page, /window\.addEventListener\(SELECT_VERSION_EVENT, onSelect\);/);
});

test("from the agent too: what it ran opens at once, a confirmed card opens it, and the card can open it again", () => {
  const chat = read(`${D}AgentChat.tsx`);
  assert.doesNotMatch(chat, /result's tabs/);
  assert.match(chat, /const made = \[\.\.\.\(res\.actions \?\? \[\]\)\]\.reverse\(\)\.find\(\(a\) => a\.kind === "tool" && a\.auto\?\.status === "done" && a\.output\);\s+if \(made\?\.kind === "tool"\) openToolResult\(made\.output\?\.versionId, made\.output\);/);
  assert.match(chat, /const output = toolOutputFor\(card\.tool, res\.result\);[\s\S]+?openToolResult\(output\?\.versionId, output\);/);
  assert.match(chat, /\{output\.versionId \? "Open the new version" : `Show \$\{output\.label\.toLowerCase\(\)\} on the canvas`\}/);
  const agent = read("lib/remix/agentChat.ts");
  assert.match(agent, /card\.output = toolOutputFor\(tool, result\);/);
  assert.match(agent, /the result was added as a NEW VERSION, open on the canvas now: say so\./);
  assert.match(agent, /output: toolOutputFor\(tool, priced\) \}\);/, "already made: shown again, nothing charged");
});
