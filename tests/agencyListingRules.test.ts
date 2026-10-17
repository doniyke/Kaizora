import test from "node:test";
import assert from "node:assert/strict";

const { decideAutoList, suggestedPriceCents } = await import(
  new URL("../lib/agency/listingRules.ts", import.meta.url).href
);

const on = { auto_list_enabled: true, auto_list_threshold: 80 };

const strong = {
  status: "ready",
  modality: "image",
  score: 86,
  usage_rights_flags: [],
  health: "ok",
  duplicate_of: null,
  listing_status: "not_listed",
};

test("an 80+ asset with clean rights and health is listed", () => {
  assert.deepEqual(decideAutoList(strong, on), { action: "list" });
  assert.deepEqual(decideAutoList({ ...strong, score: 80 }, on), { action: "list" });
});

test("nothing is listed while auto-list is off", () => {
  const decision = decideAutoList(strong, { ...on, auto_list_enabled: false });
  assert.equal(decision.action, "skip");
});

test("below the threshold, unscored, or unsellable types are skipped", () => {
  assert.equal(decideAutoList({ ...strong, score: 79 }, on).action, "skip");
  assert.equal(decideAutoList({ ...strong, score: null }, on).action, "skip");
  assert.equal(decideAutoList({ ...strong, modality: "document" }, on).action, "skip");
  assert.equal(decideAutoList({ ...strong, status: "processing" }, on).action, "skip");
  assert.equal(decideAutoList({ ...strong, listing_status: "listed" }, on).action, "skip");
});

test("rights flags, unfixed audit problems and duplicates block the listing", () => {
  const flagged = decideAutoList({ ...strong, usage_rights_flags: ["identifiable_person"] }, on);
  assert.equal(flagged.action, "block");
  assert.match(flagged.reason, /identifiable_person/);

  assert.equal(decideAutoList({ ...strong, health: "flagged" }, on).action, "block");
  assert.equal(decideAutoList({ ...strong, duplicate_of: "x" }, on).action, "block");
  // A repaired file is fine to list.
  assert.equal(decideAutoList({ ...strong, health: "repaired" }, on).action, "list");
});

test("nothing is listed before its first audit", () => {
  const decision = decideAutoList({ ...strong, health: "unchecked" }, on);
  assert.equal(decision.action, "skip");
  assert.match(decision.reason, /audit/);
});

test("Private Vault and private files are never listed, even by hand", () => {
  const manual = { auto_list_enabled: true, auto_list_threshold: 0, manual: true };
  const vault = decideAutoList(strong, { ...manual, vault_mode: true });
  assert.equal(vault.action, "skip");
  assert.match(vault.reason, /Vault/);
  const hidden = decideAutoList({ ...strong, is_private: true }, manual);
  assert.equal(hidden.action, "skip");
  assert.match(hidden.reason, /private/);
  assert.equal(decideAutoList(strong, { ...on, vault_mode: true }).action, "skip");
});

test("an unlisted asset comes back only by hand", () => {
  const unlisted = { ...strong, listing_status: "unlisted" };
  assert.equal(decideAutoList(unlisted, on).action, "skip");
  assert.equal(decideAutoList(unlisted, { ...on, manual: true }).action, "list");
});

test("accepted audit flags stop blocking, rights flags never do", () => {
  const accepted = { ...strong, audit_acknowledged_at: "2026-10-06T00:00:00Z" };
  assert.equal(decideAutoList({ ...accepted, health: "flagged" }, on).action, "list");
  assert.equal(decideAutoList({ ...accepted, duplicate_of: "x" }, on).action, "list");
  assert.equal(decideAutoList({ ...accepted, usage_rights_flags: ["minor"] }, on).action, "block");
});

test("price comes from the exact suggestion when sane, else the band", () => {
  assert.equal(suggestedPriceCents("standard($15-50)", 3500), 3500);
  assert.equal(suggestedPriceCents("standard($15-50)", 5), 2900);
  assert.equal(suggestedPriceCents("premium($50-200)"), 9900);
  assert.equal(suggestedPriceCents("free"), 900);
  assert.equal(suggestedPriceCents(null), 900);
});
