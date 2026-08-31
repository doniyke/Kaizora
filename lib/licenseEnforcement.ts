import { normalizeLicenseSlug } from "./licenses.ts";

export const COMMERCIAL_DERIVATIVE_ERROR =
  "Commercial-derived assets must retain the Commercial license.";

export type AssetLineageRecord = {
  id: string;
  owner_id: string;
  origin_creator_id?: string | null;
  origin_license?: string | null;
  root_asset_id?: string | null;
  root_creator_id?: string | null;
  upstream_royalty_required?: boolean | null;
  is_remix?: boolean | null;
  remix_data?: Record<string, unknown> | null;
};

export type LicenseTypeRecord = {
  id: string;
  slug?: string | null;
  name?: string | null;
  preserves_upstream_royalty?: boolean | null;
};

export type LicenseValidationResult = {
  allowed: boolean;
  error?: string;
};

export function licensePreservesUpstreamRoyalty(
  licenseType?: Pick<
    LicenseTypeRecord,
    "slug" | "preserves_upstream_royalty"
  > | null,
): boolean {
  if (!licenseType) return false;
  if (typeof licenseType.preserves_upstream_royalty === "boolean") {
    return licenseType.preserves_upstream_royalty;
  }
  return normalizeLicenseSlug(licenseType.slug) === "commercial";
}

export function assetHasUpstreamCommercialObligation(
  asset?: AssetLineageRecord | null,
): boolean {
  if (!asset) return false;
  if (asset.upstream_royalty_required === true) return true;

  const normalizedOrigin = normalizeLicenseSlug(asset.origin_license);
  const upstreamCreatorId = asset.root_creator_id || asset.origin_creator_id || null;
  return normalizedOrigin === "commercial" && !!upstreamCreatorId && upstreamCreatorId !== asset.owner_id;
}

export function getUpstreamRoyaltyRecipientId(
  asset?: AssetLineageRecord | null,
): string | null {
  if (!asset) return null;
  if (!assetHasUpstreamCommercialObligation(asset)) return null;
  return asset.root_creator_id || asset.origin_creator_id || null;
}

export function validateAssetLicenseChange(args: {
  asset?: AssetLineageRecord | null;
  requestedLicense?: Pick<
    LicenseTypeRecord,
    "slug" | "preserves_upstream_royalty"
  > | null;
}): LicenseValidationResult {
  if (!assetHasUpstreamCommercialObligation(args.asset)) {
    return { allowed: true };
  }

  if (!licensePreservesUpstreamRoyalty(args.requestedLicense)) {
    return {
      allowed: false,
      error: COMMERCIAL_DERIVATIVE_ERROR,
    };
  }

  return { allowed: true };
}

export function deriveLineageFromParent(args: {
  parent: AssetLineageRecord;
  newOwnerId: string;
}): Pick<
  AssetLineageRecord,
  | "origin_creator_id"
  | "origin_license"
  | "root_asset_id"
  | "root_creator_id"
  | "upstream_royalty_required"
> {
  const { parent, newOwnerId } = args;
  const parentIsCommercialGoverned =
    assetHasUpstreamCommercialObligation(parent) ||
    normalizeLicenseSlug(parent.origin_license) === "commercial";

  if (!parentIsCommercialGoverned) {
    return {
      origin_creator_id: newOwnerId,
      origin_license: null,
      root_asset_id: null,
      root_creator_id: newOwnerId,
      upstream_royalty_required: false,
    };
  }

  const rootCreatorId =
    parent.root_creator_id || parent.origin_creator_id || parent.owner_id;

  return {
    origin_creator_id: rootCreatorId,
    origin_license: "commercial",
    root_asset_id: parent.root_asset_id || parent.id,
    root_creator_id: rootCreatorId,
    upstream_royalty_required: true,
  };
}

export function buildTransactionRoyaltySnapshot(args: {
  asset: AssetLineageRecord;
  royaltyPercent: number;
}) {
  const obligation = assetHasUpstreamCommercialObligation(args.asset);
  const royaltyRecipientId = getUpstreamRoyaltyRecipientId(args.asset);

  return {
    root_asset_id: args.asset.root_asset_id || (obligation ? args.asset.id : args.asset.id),
    root_creator_id:
      args.asset.root_creator_id ||
      args.asset.origin_creator_id ||
      args.asset.owner_id,
    upstream_royalty_required: obligation,
    royalty_recipient_id: obligation ? royaltyRecipientId : null,
    royalty_percent_snapshot: obligation ? args.royaltyPercent : 0,
  };
}

export function pickCompliantAssetLicense(args: {
  asset: AssetLineageRecord;
  licenses: Array<
    Pick<LicenseTypeRecord, "id" | "slug" | "preserves_upstream_royalty"> & {
      price_override?: number | null;
      price_cents?: number | null;
      is_available?: boolean | null;
    }
  >;
}) {
  const availableLicenses = args.licenses.filter(
    (license) => license.is_available !== false,
  );

  if (assetHasUpstreamCommercialObligation(args.asset)) {
    const preservingLicenses = availableLicenses.filter(
      licensePreservesUpstreamRoyalty,
    );

    const exactCommercial = preservingLicenses.find(
      (license) => normalizeLicenseSlug(license.slug) === "commercial",
    );

    return exactCommercial || preservingLicenses[0] || null;
  }

  if (availableLicenses.length === 0) return null;

  return availableLicenses.reduce((best, current) => {
    const bestPrice = Number(best.price_override ?? best.price_cents ?? Number.MAX_SAFE_INTEGER);
    const currentPrice = Number(
      current.price_override ?? current.price_cents ?? Number.MAX_SAFE_INTEGER,
    );
    return currentPrice < bestPrice ? current : best;
  });
}
