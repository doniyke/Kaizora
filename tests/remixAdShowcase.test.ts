// Ad-type cards (Charles 2026-11-09): each card plays the creator's own versions
// of that ad type, newest first; a type with none shows a Kaizora-made example.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const sc = await import(new URL("../lib/remix/adShowcaseRules.ts", import.meta.url).href);
const ad = await import(new URL("../lib/remix/adFormatRules.ts", import.meta.url).href);

const row = (id: string, bp: string | null, media = "video", path: string | null = `p/${id}.mp4`) => ({
  id, project_id: "proj", media_type: media, output_path: path, blueprint_id: bp,
});

test("versions are grouped by their ad type, newest first, capped per type", () => {
  const fmt: Record<string, string> = { b1: "ugc", b2: "dtc", b3: "ugc", b4: "nonsense" };
  const rows = [row("1", "b1"), row("2", "b2"), row("3", "b3"), row("4", "b1"), row("5", "b1"), row("6", "b1"), row("7", "b4")];
  const g = sc.groupByAdFormat(rows, (id: string) => fmt[id]);
  assert.deepEqual(g.ugc.map((r: { id: string }) => r.id), ["1", "3", "4", "5"]);
  assert.deepEqual(g.dtc.map((r: { id: string }) => r.id), ["2"]);
  assert.equal(Object.keys(g).length, 2, "unknown ad types are ignored");
});

test("only finished pictures and videos count", () => {
  const g = sc.groupByAdFormat([row("1", "b"), row("2", "b", "audio"), row("3", "b", "video", null), row("4", null)], () => "ugc");
  assert.deepEqual(g.ugc.map((r: { id: string }) => r.id), ["1"]);
});

test("every ad type has an example clip and poster", () => {
  for (const f of ad.AD_FORMATS) {
    const e = sc.AD_EXAMPLES[f];
    for (const p of [e.video, e.poster]) {
      assert.ok(existsSync(fileURLToPath(new URL(`../public${p}`, import.meta.url))), p);
    }
  }
});

test("the showcase only reads the signed-in creator's own versions", () => {
  const src = readFileSync(fileURLToPath(new URL("../lib/remix/adShowcase.ts", import.meta.url)), "utf8");
  assert.match(src, /\.eq\("owner_id", userId\)/);
  const route = readFileSync(fileURLToPath(new URL("../app/api/remix/showcase/route.ts", import.meta.url)), "utf8");
  assert.match(route, /requireRemixUser/);
});
