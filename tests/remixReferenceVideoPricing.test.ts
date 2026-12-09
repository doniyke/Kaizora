// Reference videos sent with a new video are billed by fal as well as the video made (Charles
// 2026-11-15: a 10 s Budget video from a 10 s clip cost $2.00 = 20 billed seconds). They are cut
// to the video's length first, and their seconds are priced per quality.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const rv = await import(new URL("../lib/remix/referenceVideoPricing.ts", import.meta.url).href);
const { CREDIT_COST_FALLBACKS } = await import(new URL("../lib/creditPricing.ts", import.meta.url).href);
const ve = await import(new URL("../lib/remix/videoEditRules.ts", import.meta.url).href);
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const clip = (seconds: number | null, position = 0) => ({ role: "motion", media: "video", position, durationSeconds: seconds });
const picture = (position = 1) => ({ role: "character", media: "image", position, durationSeconds: null });
const video = (duration: number, sound?: "original" | "new") => ({ output: { type: "video", duration, ...(sound ? { sound } : {}) }, texts: [], instruction: "" });

test("one price row per quality; Premium uses the base row", () => {
  assert.equal(rv.referenceVideoActionKey("budget"), "remix_reference_video_second_budget");
  assert.equal(rv.referenceVideoActionKey("standard"), "remix_reference_video_second_standard");
  assert.equal(rv.referenceVideoActionKey(undefined), "remix_reference_video_second");
  assert.equal(rv.referenceVideoActionKey("premium"), "remix_reference_video_second");
});

test("a reference video longer than the video is cut to its length; a shorter one is sent as it is", () => {
  assert.equal(rv.referenceNeedsCut(12, 10), true);
  assert.equal(rv.referenceNeedsCut(30, 5), true);
  assert.equal(rv.referenceNeedsCut(10.4, 10), false, "half a second over is not worth a re-upload");
  assert.equal(rv.referenceNeedsCut(8, 10), false);
  assert.equal(rv.referenceNeedsCut(null, 10), false);
  assert.equal(rv.sentVideoSeconds(12, 10), 10);
  assert.equal(rv.sentVideoSeconds(8, 10), 8);
  assert.equal(rv.sentVideoSeconds(null, 10), 10, "a length never measured counts as the whole video");
});

test("a new video counts the seconds of every reference video it sends", () => {
  // Charles's test: 10 s made from his 10 s clip, sound made new, so not an edit.
  assert.equal(rv.referenceVideoSeconds(video(10, "new"), [clip(10), picture()]), 10);
  assert.equal(rv.referenceVideoSeconds(video(10, "new"), [clip(30)]), 10, "cut to 10 s first");
  assert.equal(rv.referenceVideoSeconds(video(10, "new"), [clip(12), clip(6, 2)]), 16);
  assert.equal(rv.referenceVideoSeconds(video(5, "new"), [clip(7.2)]), 5);
  assert.equal(rv.referenceVideoSeconds(video(10, "new"), [clip(4.3)]), 5, "whole seconds, rounded up");
});

test("nothing is added for a clip edit, an edit continued from the elements, a picture or no video", () => {
  assert.equal(rv.referenceVideoSeconds(video(10), [clip(10), picture()]), 0, "the clip is edited");
  assert.equal(rv.referenceVideoSeconds(video(10, "original"), [clip(12)]), 0, "kept sound: an edit");
  assert.equal(rv.referenceVideoSeconds(video(10), [clip(5)]), 0, "5 s edited, the rest from the elements (no video sent)");
  assert.equal(rv.referenceVideoSeconds({ output: { type: "image" } }, [clip(10)]), 0);
  assert.equal(rv.referenceVideoSeconds(video(10, "new"), [picture()]), 0);
});

test("the plan card says what was added and why", () => {
  const one = rv.referenceVideoNote(10, 20, 1);
  assert.match(one, /10 s of your reference video \(\+20 credits\)/);
  assert.match(one, /cut to your video's length/);
  assert.match(rv.referenceVideoNote(16, 32, 2), /your 2 reference videos/);
  assert.doesNotMatch(one, /wan|kling|seedance|fal/i, "no model or provider names on screen");
});

test("built-in prices, the migration and the rollback agree", () => {
  // 40% at the cheapest credit (Charles 2026-11-15; marginRules.ts), repriced with every credit on 2026-12-10.
  const expected = { budget: 12, standard: 22, premium: 34 };
  assert.deepEqual({ ...rv.REFERENCE_VIDEO_FALLBACK_CREDITS }, expected);
  assert.equal(CREDIT_COST_FALLBACKS.remix_reference_video_second_budget, 12);
  assert.equal(CREDIT_COST_FALLBACKS.remix_reference_video_second_standard, 22);
  assert.equal(CREDIT_COST_FALLBACKS.remix_reference_video_second, 34);
  // The first prices (2026-11-15 morning), inserted once and never overwritten by that migration.
  const sql = read("supabase/migrations/20261121_remix_reference_video_prices.sql");
  for (const [id, credits] of [["remix_reference_video_second_budget", 2], ["remix_reference_video_second_standard", 2], ["remix_reference_video_second", 6]] as const) {
    assert.match(sql, new RegExp(`\\('${id}', '${id}', ${credits},`), id);
  }
  assert.match(sql, /on conflict \(id\) do nothing/, "never overwrites a price set in superadmin");
  const rollback = read("supabase/rollbacks/20261121_remix_reference_video_prices_rollback.sql");
  assert.match(rollback, /delete from public\.credit_action_costs where id in/);
});

test("the plan's price includes the reference-video seconds, and the plan says so", () => {
  const source = read("lib/remix/blueprints.ts");
  assert.match(source, /referenceVideoSeconds\(built\.blueprint, sent\)/);
  assert.match(source, /getActionCost\(referenceVideoActionKey\(videoQuality\)\)/);
  assert.match(source, /estimateRemixCredits\(\(cost \+ referenceVideoCredits\) \* candidates, settings\)/, "in the base, so settling and refunds include it");
  assert.match(source, /code: "reference_video_seconds", severity: "warning"/);
  assert.match(source, /\.filter\(\(r\) => planned\.has\(r\.id\)\)/, "only the references the plan sends");
});

test("reference videos are cut before they are sent, on every path that sends them", () => {
  const source = read("lib/remix/falVideoGenerator.ts");
  assert.doesNotMatch(source, /videoUrls: videos\.map\(\(r\) => r\.url\)/, "no reference video sent whole");
  assert.equal(source.match(/videoUrls: await fittedVideoUrls\(videos, output\.duration\)/g)?.length, 2, "one shot and Kling likeness");
  assert.match(source, /videoSeconds: videos\.reduce\(\(sum, r\) => sum \+ sentVideoSeconds\(r\.durationSeconds, output\.duration\), 0\)/, "routing counts what is sent");
  const helper = source.slice(source.indexOf("async function fittedVideoUrls"));
  assert.match(helper, /if \(!referenceNeedsCut\(ref\.durationSeconds, seconds\)\)/);
  assert.match(helper, /trimMedia\(await fetchBuffer\(ref\.url\), 0, seconds, "video"\)/);
  assert.match(helper, /sending it whole/, "a clip that can't be cut never fails the video");
});

test("Budget says how long it usually takes, so a 14-minute wait isn't taken for a stuck one", () => {
  assert.equal(ve.expectedBudgetMinutes(10), 14);
  assert.equal(ve.expectedBudgetMinutes(2), 5);
  assert.equal(ve.editingDetail(10, "budget"), "Editing every frame of your 10 s clip: usually about 14 min");
  assert.equal(ve.editingDetail(12), "Editing every frame of your 12 s clip: usually about 6 min", "Standard and Premium as before");
  assert.equal(ve.budgetMakingDetail(10), "Making your 10 s video on Budget: usually about 14 min");
  const worker = read("lib/remix/worker.ts");
  assert.match(worker, /durationSeconds \?\? out\.duration\), out\.quality\)/);
  assert.match(worker, /out\.quality === "budget"\s+\? budgetMakingDetail\(out\.duration\)/);
});
