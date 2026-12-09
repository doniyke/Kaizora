// Charles 2026-11-15: "we can't ever lose on credits. We always have to have a margin of 30-40
// percent." Every Remix price keeps at least 40% at the cheapest credit we sell (Pro annual), the
// migration and the built-in fallbacks are that list, and nothing the studio charges for is free.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const m = await import(new URL("../lib/remix/marginRules.ts", import.meta.url).href);
const { CREDIT_COST_FALLBACKS } = await import(new URL("../lib/creditPricing.ts", import.meta.url).href);
const dub = await import(new URL("../lib/remix/dubRules.ts", import.meta.url).href);
const { pricingPageRows } = await import(new URL("../lib/remix/pricingPageRows.ts", import.meta.url).href);
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
type Row = { action: string; credits: number; worstUsd: number; verified?: false };
const LIST = m.REMIX_PRICE_LIST as Row[];

test("the cheapest credit is the Pro annual plan since the repricing: $1,200 for 7,020 credits a month, a hair under the $50 pack", () => {
  assert.equal(Math.round(m.CHEAPEST_CREDIT_USD * 100000) / 100000, 0.01425);
  assert.ok(m.CHEAPEST_CREDIT_USD <= 50 / 3500 && m.CHEAPEST_CREDIT_USD <= 10 / 500 && m.CHEAPEST_CREDIT_USD <= 30 / 1500);
  assert.equal(m.MARGIN_FLOOR, 0.4);
});

test("every price keeps 40% at the cheapest credit (the unpublished ones are marked)", () => {
  for (const r of LIST) {
    assert.ok(r.credits > 0, `${r.action}: never free`);
    if (r.verified === false) continue;
    assert.ok(m.marginAt(r.credits, r.worstUsd) >= m.MARGIN_FLOOR, `${r.action}: ${Math.round(m.marginAt(r.credits, r.worstUsd) * 100)}%`);
  }
  const unverified = LIST.filter((r) => r.verified === false).map((r) => r.action);
  assert.deepEqual(unverified.filter((a) => !/1080p|agent_chat/.test(a)), [], "only 1080p video and agent messages wait for an invoice");
});

test("credits are whole numbers per unit: a video is a whole number of credits a second", () => {
  for (const r of LIST) {
    assert.ok(Number.isInteger(r.credits), r.action);
    const video = r.action.match(/_(\d+)s(_standard|_budget)?$/);
    if (video) assert.ok(Number.isInteger(r.credits / Number(video[1])), `${r.action}: ${r.credits / Number(video[1])} a second`);
  }
});

test("the prices Charles was shown for the repricing (2026-12-05), and nothing is free", () => {
  const price = (a: string) => LIST.find((r) => r.action === a)!.credits;
  assert.equal(price("remix_project_video_480p_10s_budget"), 120, "Budget 10 s video: 120 credits ($2.40 on the $10 pack; $3.75 before)");
  assert.equal(price("remix_project_video_720p_10s_standard"), 360, "Standard 10 s video: 360 credits");
  assert.equal(price("remix_project_video_720p_10s"), 560, "Premium 10 s video: 560 credits");
  assert.equal(price("remix_image"), 18, "a picture: 18 credits");
  assert.equal(price("remix_project_video_480p_10s_standard"), 360, "Standard 480p clip edits run at 720p");
  assert.equal(price("remix_project_video_480p_10s"), 370, "Premium edits run at 1080p whatever the size asked");
  // Tools kept their dollar price: × 5.4.
  assert.equal(price("remix_project_dubbing"), 71);
  assert.equal(price("remix_project_upscale_video_premium"), 157);
  for (const a of ["remix_project_captions", "remix_project_voice_cleanup", "remix_project_sfx_separation", "remix_project_dubbing", "remix_project_lipsync", "remix_project_narration", "remix_project_upscale_video_standard", "remix_project_upscale_video_premium", "remix_project_upscale_image", "remix_project_agent_chat"]) {
    assert.ok(price(a) > 0, `${a} was free`);
  }
});

test("the built-in prices are the list, so a missing row is never free; long videos stay off until priced", () => {
  for (const r of LIST) {
    if (/_(20|25|30)s$/.test(r.action)) assert.equal(CREDIT_COST_FALLBACKS[r.action], undefined, `${r.action}: missing = not offered`);
    else assert.equal(CREDIT_COST_FALLBACKS[r.action], r.credits, r.action);
  }
});

test("the migrations set every row of the list, on staging and on a database that never had them", () => {
  // 20261122 (and 20261127 for lip sync) put every row in; the repricing (20261210) sets each to the list.
  const sql = read("supabase/migrations/20261122_remix_margin_prices.sql");
  const later = read("supabase/migrations/20261127_remix_lipsync_price.sql");
  const rescale = read("supabase/migrations/20261210_credit_rescale.sql");
  for (const r of LIST) {
    assert.match(r.action === "remix_project_lipsync" ? later : sql, new RegExp(`\\('${r.action}', '${r.action}', \\d+, '`), `${r.action}: inserted`);
    assert.match(rescale, new RegExp(`\\('${r.action}', ${r.credits}\\)`), `${r.action}: repriced`);
  }
  assert.match(later, /on conflict \(id\) do update set credits = excluded\.credits/);
  assert.match(sql, /on conflict \(id\) do update set credits = excluded\.credits, note = excluded\.note, updated_at = now\(\);/);
  const rollback = read("supabase/rollbacks/20261122_remix_margin_prices_rollback.sql");
  assert.match(rollback, /update public\.credit_action_costs set credits = 80, updated_at = now\(\) where id = 'remix_project_video_720p_10s';/, "staging's price that day");
  assert.match(rollback, /set credits = 0, updated_at = now\(\) where id = 'remix_project_dubbing';/);
});

test("dubbing is priced per started minute, the same when listed and when charged", () => {
  assert.equal(dub.dubMinutes(15), 1);
  assert.equal(dub.dubMinutes(60), 1);
  assert.equal(dub.dubMinutes(61), 2);
  assert.equal(dub.dubMinutes(300), 5);
  assert.equal(dub.dubCredits(13, 150), 39);
  const source = read("lib/remix/dubbing.ts");
  assert.match(source, /credits: dubCredits\(await getActionCost\(DUB_ACTION_KEY\), seconds \?\? 60\)/, "listed for this file");
  assert.match(source, /const cost = dubCredits\(await getActionCost\(DUB_ACTION_KEY\), seconds\);/, "charged for this file");
  const stems = read("lib/remix/stems.ts");
  assert.match(stems, /seconds: await plannedSeconds\(data\.blueprint_id\)/, "a video result's length from its plan");
  assert.match(stems, /duration_seconds"\)/, "a reference's measured length");
});

test("the pricing page lists every tool that costs credits", () => {
  const rows = pricingPageRows(LIST.map((r) => ({ id: r.action, action: r.action, credits: r.credits, note: r.action, icon: "Video" })));
  const find = (id: string) => rows.find((r: { id: string }) => r.id === id);
  assert.equal(find("remix-video-Premium").credits, "37 / 56 / 98");
  assert.equal(find("remix-video-Standard").credits, "36 / 36 / 76");
  assert.equal(find("remix-video-Budget").credits, "12");
  assert.equal(find("remix-reference-video").credits, "34 / 22 / 12");
  assert.equal(find("remix-tool-remix_project_dubbing").action, "per started minute");
  assert.equal(find("remix-tool-remix_project_dubbing").credits, "71");
  assert.equal(find("remix-tool-remix_project_agent_chat").note, "Remix Studio — Agent message");
  assert.equal(find("remix-tool-remix_project_lipsync").action, "per second of video");
  assert.equal(find("remix-tool-remix_project_lipsync").credits, "11");
  assert.equal(rows.filter((r: { id: string }) => r.id.startsWith("remix-tool-")).length, 11);
});
