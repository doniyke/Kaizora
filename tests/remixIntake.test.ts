// Automated requests into the Remix Studio (Charles 2026-11-10): campaigns,
// the Decision Layer and the agent of a creator who just bought an asset all
// use one request; the creator always comes from the verified session.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const rules = await import(new URL("../lib/remix/intakeRules.ts", import.meta.url).href);
const chat = await import(new URL("../lib/remix/agentChatRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const ok = (v: unknown) => rules.intakeSchema.safeParse(v).success;

test("a campaign or purchase request: vault assets plus what to make", () => {
  assert.equal(ok({ origin: "campaign", assetIds: [A, B], instruction: "Make a 10 second vertical ad" }), true);
  assert.equal(ok({ origin: "purchase", assetIds: [A], instruction: "Put my logo on it", quality: "budget", autoSpendLimit: 100, prefs: { type: "video", duration: 10 } }), true);
  assert.equal(ok({ origin: "purchase", assetIds: [A] }), false, "an instruction is required");
  assert.equal(ok({ origin: "purchase", assetIds: [], instruction: "x" }), false);
  assert.equal(ok({ origin: "purchase", assetIds: Array(rules.INTAKE_MAX_ASSETS + 1).fill(A), instruction: "x" }), false);
  assert.equal(ok({ origin: "someone", assetIds: [A], instruction: "x" }), false);
  assert.equal(ok({ origin: "campaign", assetIds: ["not-an-id"], instruction: "x" }), false);
});

test("a Decision Layer request: its hand-off fields, rights confirmed, no instruction needed", () => {
  const dl = { uploadedAssets: [{ path: "u/a.png" }], firstPrompt: "Fix the lighting", remixPlan: "1. relight" };
  assert.equal(ok({ origin: "decision_layer", decisionLayer: dl, rightsConfirmed: true }), true);
  assert.equal(ok({ origin: "decision_layer", decisionLayer: dl }), false, "rights must be confirmed");
  assert.equal(ok({ origin: "decision_layer", decisionLayer: dl, rightsConfirmed: true, assetIds: [A] }), false, "one kind of source per request");
  const parsed = rules.intakeSchema.parse({ origin: "decision_layer", decisionLayer: dl, rightsConfirmed: true });
  assert.equal(rules.intakeProjectSource(parsed), "decision_layer");
  // The whole plan is the request (handOffRequest), as in the studio (Charles 2026-11-17).
  assert.equal(rules.intakeMessage(parsed), chat.handOffRequest("1. relight", "Fix the lighting"));
  assert.match(rules.intakeMessage(parsed), /Decision Layer plan below\.[\s\S]*\n\n1\. relight$/);
  const promptOnly = rules.intakeSchema.parse({ origin: "decision_layer", decisionLayer: { uploadedAssets: [], firstPrompt: "Fix the lighting" }, rightsConfirmed: true });
  assert.equal(rules.intakeMessage(promptOnly), "Fix this following the Decision Layer plan: Fix the lighting");
  const noPrompt = rules.intakeSchema.parse({ origin: "decision_layer", decisionLayer: { uploadedAssets: [] }, rightsConfirmed: true });
  assert.equal(rules.intakeMessage(noPrompt), chat.HAND_OFF_AUTO_FIX);
});

test("the creator and the money are never taken from the request", () => {
  assert.equal(ok({ origin: "campaign", assetIds: [A], instruction: "x", userId: A }), false, "unknown fields are refused");
  assert.equal(ok({ origin: "campaign", assetIds: [A], instruction: "x", autoSpendLimit: chat.AUTO_SPEND_MAX + 1 }), false);
  const parsed = rules.intakeSchema.parse({ origin: "campaign", assetIds: [A], instruction: "x" });
  assert.equal(rules.intakeSpendLimit(parsed), chat.AUTO_SPEND_DEFAULT);
  assert.equal(rules.intakeSpendLimit({ ...parsed, autoSpendLimit: 0 }), 0, "0 = only price it");
  assert.equal(rules.intakeProjectSource(parsed), "library");

  const route = read("../app/api/remix/intake/route.ts");
  assert.match(route, /requireRemixUser\(req\)/);
  assert.match(route, /receiveRemixRequest\(auth\.userId, body\)/);
  const server = read("../lib/remix/intake.ts");
  assert.match(server, /createProject\(userId/, "rights are checked by the same project code as the studio");
  assert.match(server, /agentChatReply\(userId, project\.id/, "the agent does the work, with its own spend limit");
  assert.doesNotMatch(server, /reserveCredits|deductCredits/, "no separate spending path");
});

test("outcome and repeats", () => {
  assert.equal(rules.intakeOutcome({ id: "j" }, []), "started");
  assert.equal(rules.intakeOutcome(null, [{ kind: "generate" }]), "needs_approval");
  assert.equal(rules.intakeOutcome(null, []), "no_action");
  assert.deepEqual(rules.uniqueAssetIds([A, A.toUpperCase(), B]), [A, B]);
  assert.ok(rules.INTAKE_REPEAT_WINDOW_MS >= 60_000);
  assert.match(read("../lib/remix/intake.ts"), /repeatedProject\(/);
});
