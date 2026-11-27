import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { keepRescoreCredits, rescoreAction, rescoreReservation, RESCORE_RESERVATION_KEY } = await import(
  new URL("../lib/agency/rescoreBillingRules.ts", import.meta.url).href
);

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("an MCP re-score is charged at the Decision Layer's own price row for the file type", () => {
  assert.equal(rescoreAction("video"), "decision_layer_video");
  assert.equal(rescoreAction("image"), "decision_layer_image");
  assert.equal(rescoreAction("audio"), "decision_layer_audio");
  assert.equal(rescoreAction("text"), "decision_layer_text");
  assert.equal(rescoreAction("document"), "decision_layer_text");
});

test("a file the Decision Layer can't score is refused, not charged", () => {
  assert.equal(rescoreAction("other"), null);
  assert.equal(rescoreAction(null), null);
  assert.equal(rescoreAction("toString"), null);
});

test("the credits are kept only when a score came back", () => {
  assert.equal(keepRescoreCredits({ score: 82 }), true);
  assert.equal(keepRescoreCredits({ score: 0 }), true);
  assert.equal(keepRescoreCredits({ score: null }), false);
  assert.equal(keepRescoreCredits({ skipped: "asset deleted" }), false);
  assert.equal(keepRescoreCredits(null), false);
});

test("only a job that carries held credits is settled or refunded", () => {
  assert.equal(rescoreReservation({ [RESCORE_RESERVATION_KEY]: "r-1" }), "r-1");
  assert.equal(rescoreReservation({}), null);
  assert.equal(rescoreReservation({ [RESCORE_RESERVATION_KEY]: "" }), null);
  assert.equal(rescoreReservation(null), null);
});

test("MCP's rescore_asset goes through the paid path, and the worker settles it", () => {
  const mcp = read("../lib/agency/mcpServer.ts");
  assert.match(mcp, /requestPaidAnalysis\(auth\.ownerId, asset_id\)/);
  assert.doesNotMatch(mcp, /requestAnalysis\(/);
  assert.match(mcp, /SPENDS CREDITS/);
  const worker = read("../lib/agency/worker.ts");
  assert.match(worker, /finishPaidRescore\(job, keepRescoreCredits\(result\) \? "keep" : "refund"\)/);
  assert.match(worker, /finishPaidRescore\(job, "refund"\)/);
});
