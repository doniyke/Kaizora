import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const { decideListing, carriesCommercialObligation } = await import(
  new URL("../lib/remix/listingRules.ts", import.meta.url).href
);

const ref = (o: Record<string, unknown>) => ({
  position: 0,
  ownership: "licensed",
  sourceAssetId: null,
  isOwner: false,
  heldLicense: null,
  assetOriginLicense: null,
  ...o,
});

const commercial = (id: string, position: number) =>
  ref({ sourceAssetId: id, position, heldLicense: "commercial" });
const royaltyFree = (id: string, position: number) =>
  ref({ sourceAssetId: id, position, heldLicense: "royalty-free" });
const owned = (id: string, position: number, originLicense: string | null = null) =>
  ref({ sourceAssetId: id, position, ownership: "owned", isOwner: true, assetOriginLicense: originLicense });
const external = (position: number) => ref({ ownership: "external", position });

test("which references carry a royalty obligation", () => {
  assert.equal(carriesCommercialObligation(commercial("a", 0)), true);
  assert.equal(carriesCommercialObligation(royaltyFree("a", 0)), false);
  assert.equal(carriesCommercialObligation(owned("a", 0)), false);
  assert.equal(carriesCommercialObligation(owned("a", 0, "commercial")), true, "own Commercial derivative");
  assert.equal(carriesCommercialObligation(external(0)), false);
});

test("one Commercial reference: listable, that asset is the parent", () => {
  const d = decideListing([owned("mine", 0), commercial("theirs", 1)]);
  assert.equal(d.listable, true);
  assert.equal(d.parentAssetId, "theirs");
  assert.deepEqual(d.blockReasons, []);
});

test("no Commercial reference: listable, first library asset is the parent", () => {
  const d = decideListing([royaltyFree("rf", 1), owned("mine", 0)]);
  assert.equal(d.listable, true);
  assert.equal(d.parentAssetId, "mine");
});

test("two Commercial references: blocked, but the first keeps its royalty lineage", () => {
  const d = decideListing([commercial("b", 2), commercial("a", 1), owned("mine", 0)]);
  assert.equal(d.listable, false);
  assert.equal(d.commercialCount, 2);
  assert.equal(d.parentAssetId, "a");
  assert.match(d.blockReasons[0], /two or more Commercial/);
});

test("an own Commercial derivative plus a bought Commercial asset also counts as two", () => {
  const d = decideListing([owned("mine", 0, "commercial"), commercial("theirs", 1)]);
  assert.equal(d.listable, false);
});

test("any external upload blocks listing", () => {
  const d = decideListing([owned("mine", 0), external(1)]);
  assert.equal(d.listable, false);
  assert.equal(d.parentAssetId, "mine");
  assert.match(d.blockReasons[0], /uploaded files/);
});

test("Decision Layer / upload-only projects: no parent, not listable", () => {
  const d = decideListing([external(0), external(1)]);
  assert.equal(d.parentAssetId, null);
  assert.equal(d.listable, false);
});

test("both reasons are reported together", () => {
  const d = decideListing([commercial("a", 0), commercial("b", 1), external(2)]);
  assert.equal(d.blockReasons.length, 2);
});

// ── Save path (static: needs a database to run) ─────────────

const save = readFileSync(fileURLToPath(new URL("../lib/remix/saveVersion.ts", import.meta.url)), "utf8");

test("saving is idempotent, re-checks rights and rolls back on failure", () => {
  assert.match(save, /if \(version\.saved_asset_id\) \{/);
  assert.match(save, /lookupRemixRights\(userId, ref\.source_asset_id\)/);
  assert.match(save, /await rollbackSavedAsset\(assetId, storagePath\);/);
});

test("the listing decision is recorded on the asset; one parent link only", () => {
  assert.match(save, /listingBlocked: !listing\.listable,/);
  assert.match(save, /listingBlockReasons: listing\.blockReasons,/);
  assert.equal((save.match(/from\("remix_relations"\)\.insert/g) || []).length, 1);
  assert.match(save, /if \(lineage\.originLicense === "commercial"\) await ensureCommercialLicense/);
});

// ── Marketplace enforcement of listingBlocked ───────────────

import { readFileSync as readSrc } from "node:fs";
const src = (p: string) => readSrc(new URL(p, import.meta.url), "utf8");
const { listingBlockOf } = await import(new URL("../lib/remix/listingRules.ts", import.meta.url).href);

test("listingBlockOf reads the block and its reasons from remix_data", () => {
  assert.deepEqual(listingBlockOf(null), { blocked: false, reasons: [] });
  assert.deepEqual(listingBlockOf({ listingBlocked: false, listingBlockReasons: ["x"] }), { blocked: false, reasons: [] });
  assert.deepEqual(listingBlockOf({ listingBlocked: "true" }), { blocked: false, reasons: [] }, "only a real true blocks");
  assert.deepEqual(listingBlockOf({ listingBlocked: true, listingBlockReasons: ["Uses 2 Commercial references.", "", 5] }), {
    blocked: true,
    reasons: ["Uses 2 Commercial references."],
  });
  const fallback = listingBlockOf({ listingBlocked: true });
  assert.equal(fallback.blocked, true);
  assert.match(fallback.reasons[0], /can't be listed on the marketplace/);
});

test("owner self-publish refuses blocked remixes before moderation runs", () => {
  const route = src("../app/api/assets/moderate/route.ts");
  assert.match(route, /title, description, remix_data"\)/);
  const guard = route.indexOf("listingBlockOf(asset.remix_data)");
  const publish = route.indexOf("moderateAndPublish(asset");
  assert.ok(guard > 0 && guard < publish, "block check runs before publishing");
  assert.match(route, /status: 422/);
});

test("admin approval refuses blocked remixes before making them public", () => {
  const route = src("../app/api/admin/moderation/action/route.ts");
  const guard = route.indexOf("listingBlockOf(");
  const publish = route.indexOf(".update({ is_public: true, moderation_status: \"approved\" })");
  assert.ok(guard > 0 && guard < publish, "block check runs before approval");
  assert.match(route, /status: 409/);
});

test("database rule: blocked assets can't go public and the block can't be lifted by users", () => {
  const sql = src("../supabase/migrations/20261102_remix_listing_block.sql");
  assert.match(sql, /before insert or update of is_public, remix_data on public\.assets/);
  assert.match(sql, /if is_blocked and coalesce\(new\.is_public, false\) then\s+raise exception 'listing_blocked/);
  assert.match(sql, /if was_blocked and not is_blocked and coalesce\(auth\.role\(\), ''\) <> 'service_role' then/);
  assert.match(sql, /blocked_but_public/);
});
