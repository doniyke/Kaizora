import test from "node:test";
import assert from "node:assert/strict";

const billing = await import(new URL("../lib/remix/billingRules.ts", import.meta.url).href);
const bp = await import(new URL("../lib/remix/blueprintRules.ts", import.meta.url).href);

const person = {
  id: "r1", role: "character", position: 0, media_type: "image", dna_status: "ready",
  dna: { identity: { face: "oval face" }, text_and_logos: [], style: "cinematic" },
};
const product = {
  id: "r2", role: "product", position: 1, media_type: "image", dna_status: "ready",
  dna: { identity: {}, text_and_logos: ["ACME"], style: "studio" },
};
const input = (o: Record<string, unknown> = {}) => bp.blueprintInputSchema.parse(o);

// ── Retry billing ───────────────────────────────────────────

test("settings fall back to defaults and clamp bad values", () => {
  assert.deepEqual(billing.normalizeRetryBilling([]), billing.DEFAULT_RETRY_BILLING);
  const s = billing.normalizeRetryBilling([
    { key: "remix_retry_billing_mode", value_text: "bogus" },
    { key: "remix_max_auto_retries", value_number: 99 },
    { key: "remix_retry_cost_percent", value_number: -5 },
  ]);
  assert.equal(s.mode, "reserve_refund");
  assert.equal(s.maxRetries, billing.MAX_AUTO_RETRIES_LIMIT);
  assert.equal(s.retryCostPercent, 0);
});

test("superadmin input is validated strictly", () => {
  assert.equal(billing.validateRetryBillingInput({ mode: "free", maxRetries: 2, retryCostPercent: 50 }).ok, true);
  assert.equal(billing.validateRetryBillingInput({ mode: "x", maxRetries: 2, retryCostPercent: 50 }).ok, false);
  assert.equal(billing.validateRetryBillingInput({ mode: "free", maxRetries: 9, retryCostPercent: 50 }).ok, false);
  assert.equal(billing.validateRetryBillingInput({ mode: "free", maxRetries: 1.5, retryCostPercent: 50 }).ok, false);
  assert.equal(billing.validateRetryBillingInput({ mode: "free", maxRetries: 2, retryCostPercent: 101 }).ok, false);
});

test("reserve & refund: reserve worst case, keep only what was used", () => {
  const e = billing.estimateRemixCredits(20, { mode: "reserve_refund", maxRetries: 2, retryCostPercent: 100 });
  assert.equal(e.reservedCredits, 60);
  assert.equal(e.minimumCredits, 20);
  assert.equal(billing.creditsToKeep(e, 0), 20);
  assert.equal(billing.creditsToKeep(e, 1), 40);
  assert.equal(billing.creditsToKeep(e, 5), 60);
});

test("free retries: reserve and charge one attempt only", () => {
  const e = billing.estimateRemixCredits(20, { mode: "free", maxRetries: 2, retryCostPercent: 100 });
  assert.equal(e.reservedCredits, 20);
  assert.equal(billing.creditsToKeep(e, 2), 20);
});

test("pay per retry uses the configured percentage", () => {
  const e = billing.estimateRemixCredits(20, { mode: "per_attempt", maxRetries: 2, retryCostPercent: 50 });
  assert.equal(e.retryCredits, 10);
  assert.equal(e.reservedCredits, 40);
  assert.equal(billing.creditsToKeep(e, 1), 30);
});

test("zero retries means no extra reservation", () => {
  const e = billing.estimateRemixCredits(20, { mode: "reserve_refund", maxRetries: 0, retryCostPercent: 100 });
  assert.equal(e.reservedCredits, 20);
});

// ── Blueprint input ─────────────────────────────────────────

test("input schema rejects unknown elements and keys", () => {
  assert.equal(bp.blueprintInputSchema.safeParse({ keep: ["soul"] }).success, false);
  assert.equal(bp.blueprintInputSchema.safeParse({ change: { gravity: "low" } }).success, false);
  assert.equal(bp.blueprintInputSchema.safeParse({ hack: true }).success, false);
  assert.equal(bp.blueprintInputSchema.safeParse({ fidelity: 101 }).success, false);
  assert.equal(bp.blueprintInputSchema.safeParse({ output: { aspectRatio: "7:3" } }).success, false);
});

// ── Conflicts ───────────────────────────────────────────────

const codes = (i: Record<string, unknown>, refs: unknown[]) =>
  bp.detectConflicts(input(i), refs).map((c: { code: string }) => c.code);

test("no elements is a note, not a block (Charles 2026-11-23); DNA not ready still blocks", () => {
  const none = bp.detectConflicts(input({ instruction: "x" }), []);
  assert.deepEqual(none.map((c: { code: string; severity: string }) => [c.code, c.severity]), [["no_elements", "warning"]]);
  assert.ok(codes({ instruction: "x" }, [{ ...person, dna_status: "pending" }]).includes("dna_not_ready"));
});

test("blocks when nothing is changed or added", () => {
  assert.ok(codes({ keep: ["face"] }, [person]).includes("nothing_to_change"));
});

test("blocks contradictory keep/change pairs", () => {
  assert.ok(codes({ keep: ["clothing"], change: { clothing: "red dress" } }, [person]).includes("keep_clothing_vs_change_clothing"));
  assert.ok(codes({ keep: ["background"], change: { location: "Tokyo" } }, [person]).includes("keep_background_vs_change_location"));
});

test("blocks keeping a face when no person is in the references", () => {
  assert.ok(codes({ keep: ["face"], instruction: "x" }, [product]).includes("no_person_to_keep"));
});

test("warns about multiple characters and missing logos", () => {
  const two = [person, { ...person, id: "r3", position: 2 }];
  assert.ok(codes({ keep: ["face"], instruction: "x" }, two).includes("multiple_characters"));
  assert.ok(codes({ keep: ["logo"], instruction: "x" }, [person]).includes("no_logo_found"));
});

// ── Building ────────────────────────────────────────────────

test("builds a full blueprint for the Tokyo example", () => {
  const r = bp.buildBlueprint(
    input({
      keep: ["character_identity", "face", "hair", "clothing"],
      change: { location: "Tokyo street", time_of_day: "night", weather: "light rain", camera: "35mm tracking shot" },
      add: ["neon signs"],
      instruction: "Walking through Tokyo at night in light rain.",
      output: { aspectRatio: "16:9", resolution: "2K" },
    }),
    [product, person],
  );
  assert.equal(r.ok, true);
  const b = r.blueprint;
  assert.deepEqual(b.sources.map((s: { referenceId: string }) => s.referenceId), ["r1", "r2"]);
  assert.equal(b.preserve.face, 100);
  assert.equal(b.modify.location, "Tokyo street");
  assert.deepEqual(b.create, ["neon signs"]);
  assert.equal(b.camera.direction, "35mm tracking shot");
  assert.equal(b.validationPlan.face, "face_match");
  assert.equal(b.validationPlan.clothing, "gemini_visual");
  assert.deepEqual(b.output, { type: "image", aspectRatio: "16:9", resolution: "2K" });
  assert.ok(b.limitations.length >= 2);
});

test("does not build when a blocking conflict exists", () => {
  const r = bp.buildBlueprint(input({ keep: ["face"] }), [person]);
  assert.equal(r.ok, false);
  assert.ok(r.conflicts.length > 0);
});

test("face is checked visually when there is no face to match", () => {
  const r = bp.buildBlueprint(input({ keep: ["product", "logo"], change: { background: "marble" } }), [product]);
  assert.equal(r.ok, true);
  assert.equal(r.blueprint.validationPlan.product, "gemini_visual");
  assert.match(r.blueprint.limitations.join(" "), /Logo/);
});
