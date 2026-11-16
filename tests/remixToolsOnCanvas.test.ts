// Charles 2026-11-16: "Of these only upscale allows the content to render on the screen like a
// generation. The others I have to download. It would be nice if it rendered on the canvas"; "I wasn't
// sure how the flow worked or what to press to generate"; and one chip per element in the prompt bar
// ("Curious what this looks like").
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const D = "app/remix/studio/[projectId]/";
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const chips = await import(new URL(`../${D}elementChips.ts`, import.meta.url).href);

test("every tool puts what it made on the canvas, and each output can be shown again or downloaded", () => {
  const cases: Array<[string, RegExp]> = [
    // These four open the new version they made (remixToolVersions.test.ts), else show it on the canvas.
    ["UpscaleBar.tsx", /openToolResult\(res\.version_id, output\(res\.upscale\)\)/],
    ["CaptionsBar.tsx", /if \(video\) openToolResult\(res\.version_id, output\(video\)\)/],
    ["DubBar.tsx", /if \(made\) openToolResult\(res\.version_id, output\(made\)\)/],
    ["VoiceCleanBar.tsx", /if \(res\.url\) openToolResult\(res\.version_id, output\(res\.url\)\)/],
    ["SfxBar.tsx", /if \(res\.result\) showOnCanvas\(outputs\(res\.result\)\[0\]\)/],
    ["StemsBar.tsx", /if \(first\) showOnCanvas\(output\(first\)\)/],
    ["NarrationBar.tsx", /if \(res\.url\) showOnCanvas\(\{ label: `Narration · \$\{voice\}`/],
  ];
  for (const [file, shows] of cases) {
    const source = read(`${D}${file}`);
    assert.match(source, shows, `${file}: shown when it is made`);
    assert.match(source, /<ToolAction/, `${file}: one clear button`);
    assert.doesNotMatch(source, /Confirm: use/, `${file}: the old small confirm link is gone`);
    if (file !== "NarrationBar.tsx") assert.match(source, /<OutputChips/, `${file}: each output can be shown again`);
  }
  assert.match(read("lib/remix/narration.ts"), /const url = await storageFileUrl\(UPLOAD_BUCKET, path\)\.catch\(\(\) => null\);\s+return \{ reference, url,/);
});

test("the shared button says what it does and its price, and asks once before spending", () => {
  const kit = read(`${D}ToolKit.tsx`);
  assert.match(kit, /\{busy \? busyLabel : `\$\{label\} · \$\{price\}`\}/);
  assert.match(kit, /onClick=\{\(\) => \(credits === 0 \? onRun\(\) : setConfirming\(true\)\)\}/);
  assert.match(kit, /Use \{credits\} credits\?/);
  assert.match(kit, /if \(!output\.media\) return;/, "a caption file only downloads");
  assert.match(kit, /window\.dispatchEvent\(new CustomEvent<ToolOutput>\(SHOW_TOOL_OUTPUT_EVENT, \{ detail: output \}\)\)/);
});

test("the canvas shows a tool's output like a generation, with the way back, for the version it came from", () => {
  const canvas = read(`${D}CanvasView.tsx`);
  assert.match(canvas, /window\.addEventListener\(SHOW_TOOL_OUTPUT_EVENT, onShow\)/);
  assert.match(canvas, /const visible = shown && shown\.forVersion === currentVersion \? shown\.output : null;/);
  assert.match(canvas, /\{visible \? \(\s+<ToolOutputView output=\{visible\} onBack=\{\(\) => setShown\(null\)\} \/>/);
  assert.match(canvas, /if \(visible\) \{\s+return \(/, "also before there is a result (a narration, a cleaned track)");
  const kit = read(`${D}ToolKit.tsx`);
  assert.match(kit, /Showing: <strong/);
  assert.match(kit, /Back to the result/);
});

test("one chip per element: its pictures and sheet fold together; loose files keep their own", () => {
  const ref = (id: string, role: string, name?: string, extra: Record<string, unknown> = {}, media = "image") => ({ id, role, media_type: media, dna: name ? { name, ...extra } : { subject: "x" } });
  const refs = [
    ref("v1", "motion", undefined, {}, "video"),
    ref("c-sheet", "character", "Cleo", { sheet: true }),
    ref("c1", "character", "Cleo"),
    ref("c2", "character", "cleo"),
    ref("j1", "product", "JAVO"),
    ref("j2", "product", "JAVO"),
    ref("j3", "product", "JAVO"),
    ref("loose", "other"),
    ref("song", "music", "Theme", {}, "audio"),
  ];
  const result = chips.elementChips(refs);
  assert.deepEqual(result.map((c: { name: string | null; refs: unknown[] }) => [c.name, c.refs.length]), [
    [null, 1], ["Cleo", 3], ["JAVO", 3], [null, 1], [null, 1],
  ]);
  assert.equal(result[1].cover.id, "c1", "a photo on the chip, not the sheet");
  assert.equal(chips.elementChips([ref("s", "character", "Maya", { sheet: true })])[0].cover.id, "s", "the sheet when it is all there is");
  assert.equal(chips.elementChips([ref("a", "character", "Max"), ref("b", "product", "Max")]).length, 2, "the same name in two roles is two elements");
});

test("the prompt bar draws the chips; the eye leaves a whole element out, or puts it all back", () => {
  const bar = read(`${D}AgentPrompt.tsx`);
  assert.match(bar, /const chips = elementChips\(references\);/);
  assert.match(bar, /onClick=\{\(\) => selection\.toggleMany\(ids\)\}/);
  assert.match(bar, /\{count === 1 && \(/, "a whole element is removed in Elements, where each picture shows");
  const sel = read(`${D}referenceSelection.ts`);
  assert.match(sel, /const allOut = many\.every\(\(id\) => current\.includes\(id\)\);/);
  assert.match(sel, /const next = allOut \? current\.filter\(\(x\) => !many\.includes\(x\)\) : \[\.\.\.new Set\(\[\.\.\.current, \.\.\.many\]\)\];/);
});
