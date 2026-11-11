// Lineage parent and marketplace eligibility for a saved remix project
// version. A project can mix several references; the existing lineage model
// supports one parent asset, so:
//   - 2+ Commercial obligations → save/download only, never listed
//     (decided 2026-10-27: no royalty split between creators)
//   - any external upload (incl. Decision Layer files) → never listed
//   - otherwise listable, with one parent carrying the lineage
// Pure — no server imports.

import type { LicenseSlug } from "../licenses.ts";

export type ListingReference = {
  position: number;
  ownership: "owned" | "licensed" | "external";
  sourceAssetId: string | null;
  isOwner: boolean;
  heldLicense: LicenseSlug | null;
  /** The source asset's own lineage tag (an owned asset may itself be a Commercial derivative). */
  assetOriginLicense: string | null;
};

export type ListingDecision = {
  /** Asset the remix is linked to for lineage (remix_relations / originalAssetId). */
  parentAssetId: string | null;
  parent: ListingReference | null;
  listable: boolean;
  blockReasons: string[];
  commercialCount: number;
};

/** A reference that carries a royalty obligation to another creator. */
export function carriesCommercialObligation(ref: ListingReference): boolean {
  if (!ref.sourceAssetId) return false;
  if (!ref.isOwner) return ref.heldLicense === "commercial";
  return (ref.assetOriginLicense || "").toLowerCase() === "commercial";
}

export function decideListing(references: ListingReference[]): ListingDecision {
  const sorted = [...references].sort((a, b) => a.position - b.position);
  const commercial = sorted.filter(carriesCommercialObligation);
  const library = sorted.filter((r) => r.sourceAssetId);
  const external = sorted.filter((r) => r.ownership === "external");

  const blockReasons: string[] = [];
  if (commercial.length >= 2) {
    blockReasons.push(
      "Uses two or more Commercial-licensed references from other creators — it can be saved and downloaded, but not listed.",
    );
  }
  if (external.length > 0) {
    blockReasons.push("Uses uploaded files that are not Kaizora assets — it can be saved and downloaded, but not listed.");
  }

  // The parent keeps at least one royalty obligation intact even when listing is blocked.
  const parent = commercial[0] ?? library[0] ?? null;
  return {
    parentAssetId: parent?.sourceAssetId ?? null,
    parent,
    listable: blockReasons.length === 0,
    blockReasons,
    commercialCount: commercial.length,
  };
}

const DEFAULT_BLOCK_REASON =
  "This remix can't be listed on the marketplace because of the rights of the references it was made from.";

/**
 * Whether a saved asset is barred from the marketplace, read from its
 * remix_data (set when a Remix Canvas version is saved). Used by every path
 * that can publish an asset.
 */
export function listingBlockOf(remixData: unknown): { blocked: boolean; reasons: string[] } {
  const data = (remixData && typeof remixData === "object" ? remixData : {}) as {
    listingBlocked?: unknown;
    listingBlockReasons?: unknown;
  };
  if (data.listingBlocked !== true) return { blocked: false, reasons: [] };
  const reasons = Array.isArray(data.listingBlockReasons)
    ? data.listingBlockReasons.filter((r): r is string => typeof r === "string" && r.trim().length > 0)
    : [];
  return { blocked: true, reasons: reasons.length ? reasons : [DEFAULT_BLOCK_REASON] };
}
