import test from "node:test";
import assert from "node:assert/strict";

const {
  assetHasUpstreamCommercialObligation,
  buildTransactionRoyaltySnapshot,
  deriveLineageFromParent,
  pickCompliantAssetLicense,
  validateAssetLicenseChange,
} = await import(new URL("../lib/licenseEnforcement.ts", import.meta.url).href);

test("original commercial asset is not treated as upstream-obligated", () => {
  assert.equal(
    assetHasUpstreamCommercialObligation({
      id: "a",
      owner_id: "creator-a",
      origin_creator_id: "creator-a",
      origin_license: "commercial",
      root_asset_id: "a",
      root_creator_id: "creator-a",
      upstream_royalty_required: false,
    }),
    false,
  );
});

test("commercial derivative must stay commercial", () => {
  const asset = {
    id: "b",
    owner_id: "creator-b",
    origin_creator_id: "creator-a",
    origin_license: "commercial",
    root_asset_id: "a",
    root_creator_id: "creator-a",
    upstream_royalty_required: true,
  };

  assert.equal(
    validateAssetLicenseChange({
      asset,
        requestedLicense: {
        slug: "commercial",
        preserves_upstream_royalty: true,
      },
    }).allowed,
    true,
  );

  assert.equal(
    validateAssetLicenseChange({
      asset,
        requestedLicense: {
        slug: "royalty-free",
        preserves_upstream_royalty: false,
      },
    }).allowed,
    false,
  );

  assert.equal(
    validateAssetLicenseChange({
      asset,
        requestedLicense: {
        slug: "personal",
        preserves_upstream_royalty: false,
      },
    }).allowed,
    false,
  );

  assert.equal(
    validateAssetLicenseChange({
      asset,
        requestedLicense: {
        slug: "enterprise",
        preserves_upstream_royalty: false,
      },
    }).allowed,
    false,
  );
});

test("commercial lineage survives multi-generation remixes", () => {
  const assetA = {
    id: "asset-a",
    owner_id: "creator-a",
    origin_creator_id: "creator-a",
    origin_license: "commercial",
    root_asset_id: "asset-a",
    root_creator_id: "creator-a",
    upstream_royalty_required: false,
  };

  const assetB = {
    id: "asset-b",
    owner_id: "creator-b",
    ...deriveLineageFromParent({ parent: assetA, newOwnerId: "creator-b" }),
  };
  const assetC = {
    id: "asset-c",
    owner_id: "creator-c",
    ...deriveLineageFromParent({ parent: assetB, newOwnerId: "creator-c" }),
  };
  const assetD = {
    id: "asset-d",
    owner_id: "creator-d",
    ...deriveLineageFromParent({ parent: assetC, newOwnerId: "creator-d" }),
  };

  assert.deepEqual(
    {
      root_asset_id: assetB.root_asset_id,
      root_creator_id: assetB.root_creator_id,
      origin_license: assetB.origin_license,
      upstream_royalty_required: assetB.upstream_royalty_required,
    },
    {
      root_asset_id: "asset-a",
      root_creator_id: "creator-a",
      origin_license: "commercial",
      upstream_royalty_required: true,
    },
  );

  assert.equal(assetC.root_asset_id, "asset-a");
  assert.equal(assetC.root_creator_id, "creator-a");
  assert.equal(assetD.root_asset_id, "asset-a");
  assert.equal(assetD.root_creator_id, "creator-a");
  assert.equal(assetD.origin_license, "commercial");
  assert.equal(assetD.upstream_royalty_required, true);
});

test("resale/bundle helper chooses preserving license for commercial derivatives", () => {
  const chosen = pickCompliantAssetLicense({
    asset: {
      id: "asset-b",
      owner_id: "creator-b",
      origin_creator_id: "creator-a",
      origin_license: "commercial",
      root_asset_id: "asset-a",
      root_creator_id: "creator-a",
      upstream_royalty_required: true,
    },
    licenses: [
      {
        id: "l1",
        slug: "royalty-free",
        preserves_upstream_royalty: false,
        price_cents: 1000,
      },
      {
        id: "l2",
        slug: "commercial",
        preserves_upstream_royalty: true,
        price_cents: 1500,
      },
    ],
  });

  assert.equal(chosen?.slug, "commercial");
});

test("royalty snapshot preserves the upstream recipient for commercial derivatives", () => {
  const snapshot = buildTransactionRoyaltySnapshot({
    asset: {
      id: "asset-b",
      owner_id: "creator-b",
      origin_creator_id: "creator-a",
      origin_license: "commercial",
      root_asset_id: "asset-a",
      root_creator_id: "creator-a",
      upstream_royalty_required: true,
    },
    royaltyPercent: 4.5,
  });

  assert.deepEqual(snapshot, {
    root_asset_id: "asset-a",
    root_creator_id: "creator-a",
    upstream_royalty_required: true,
    royalty_recipient_id: "creator-a",
    royalty_percent_snapshot: 4.5,
  });
});
