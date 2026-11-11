// B-roll packs (Social preset, §14 "B-roll"): a ready campaign set of short
// supporting clips, each an ordinary video run (no new price or pipeline).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const cr = await import(new URL("../lib/remix/campaignRules.ts", import.meta.url).href);
const bp = await import(new URL("../lib/remix/blueprintRules.ts", import.meta.url).href);
const presets = await import(new URL("../lib/remix/presets.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("the B-roll pack expands into 6 video runs, one shot each, keeping the rest of the plan", () => {
  const base = bp.blueprintInputSchema.parse({ output: { type: "video" }, keep: ["product"] });
  const out = cr.expandCampaign(base, cr.BROLL_PACK);
  assert.equal(out.ok, true);
  assert.equal(out.inputs.length, 6);
  for (const [i, input] of out.inputs.entries()) {
    assert.equal(input.change.action, cr.BROLL_PACK.values[i]);
    assert.deepEqual(input.keep, ["product"], "the plan's keeps stay");
    assert.match(input.change.action, /no one talking to camera/);
    assert.equal(cr.campaignVersionLabel(input.campaign)!.startsWith("B-roll · "), true);
  }
});

test("studio offers the pack for video only; presets describe what exists now", () => {
  const ui = read("../app/remix/studio/[projectId]/IntentPanel.tsx");
  assert.match(ui, /\{input\.output\.type === "video" && \(\s*<button[\s\S]*?Fill with a B-roll pack/);
  const all = presets.PRESETS.flatMap((p: { unsupported: string[] }) => p.unsupported).join(" ");
  assert.doesNotMatch(all, /B-roll packs are not available|Voice cleanup, translation and dubbing are not supported|Captions and on-screen text are not added/);
});
