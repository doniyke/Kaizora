// Long videos (v1.0 duration in the blueprint; Seedance 2.5 makes 4–30 s):
// 20/25/30 s are offered only once the superadmin prices them; 0 means "not
// offered yet", never free. Reference clips up to 30 s. No backup over 15 s.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const gate = await import(new URL("../lib/remix/videoLengthRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("the price gate: an unpriced long video is refused; priced, it is allowed; short videos are untouched", () => {
  const conflict = gate.longVideoPriceProblem({ type: "video", duration: 30 }, 0);
  assert.equal(conflict?.severity, "blocking");
  assert.equal(conflict?.code, "long_video_not_priced");
  assert.equal(gate.longVideoPriceProblem({ type: "video", duration: 30 }, 120), null);
  assert.equal(gate.longVideoPriceProblem({ type: "video", duration: 15 }, 0), null, "5–15 s keep their own rules");
  assert.equal(gate.longVideoPriceProblem({ type: "image" }, 0), null);
});

test("lengths offered per resolution follow the prices", () => {
  const offered = gate.offeredVideoLengths((res: string, d: number) => (res === "720p" && d === 20 ? 90 : 0));
  assert.deepEqual(offered["720p"], [5, 10, 15, 20]);
  assert.deepEqual(offered["480p"], [5, 10, 15]);
  assert.deepEqual(offered["1080p"], [5, 10, 15]);
});

test("wired in: the plan refuses before pricing; the studio lists only priced lengths; the browser allows 30 s clips", () => {
  const b = read("../lib/remix/blueprints.ts");
  assert.ok(b.indexOf("longVideoPriceProblem(") < b.indexOf("estimateRemixCredits("), "refused before any estimate or charge");
  const ui = read("../app/remix/studio/[projectId]/IntentPanel.tsx");
  assert.match(ui, /remixFetch<\{ lengths: Record<string, number\[\]> \}>\("\/api\/remix\/video-lengths"\)/);
  assert.match(ui, /VIDEO_DURATIONS\.filter\(\s*\(d\) => d <= 15 \|\| \(offeredLengths/, "unpriced lengths are not listed");
  assert.doesNotMatch(ui, /price not set yet/);
  assert.match(read("../app/api/remix/video-lengths/route.ts"), /const auth = await requireRemixUser\(req\);/);
  assert.match(read("../app/remix/studio/[projectId]/ReferenceStack.tsx"), /const MAX_VIDEO_SECONDS = VIDEO_REFERENCE_MAX_SECONDS;/, "the same limit as the server");
  const sql = read("../supabase/migrations/20261115_remix_long_video_prices.sql");
  assert.equal((sql.match(/,\s+0, 'Remix Project — Video \d+p \((20|25|30)s\) · 0 = not offered'/g) || []).length, 9);
  assert.match(sql, /on conflict \(id\) do nothing/, "never overwrites a price the superadmin set");
});
