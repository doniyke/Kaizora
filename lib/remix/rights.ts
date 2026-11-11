import { supabaseAdmin } from "@/lib/supabaseServer";
import {
  checkRemixSource,
  remixRightsFor,
  strongestLicense,
  type RemixRights,
} from "@/lib/remix/sourceAccess";

/** The source id the studio uses for content handed over by Decision Layer. */
export const DECISION_LAYER_SOURCE_ID = "new";

export type RemixSourceAsset = {
  id: string;
  owner_id: string;
  title: string | null;
  content_type: string | null;
  storage_path: string | null;
  thumbnail_path: string | null;
  origin_creator_id: string | null;
  origin_license: string | null;
};

export type RemixRightsLookup =
  | { found: false; error?: string }
  | { found: true; asset: RemixSourceAsset; rights: RemixRights };

/**
 * The caller's remix rights on an asset, from ownership or the strongest
 * license they bought. Shared by GET /api/assets/[id]/remix-rights (the UI
 * gate) and the generation route (the server-side enforcement).
 */
export async function lookupRemixRights(
  userId: string,
  assetId: string,
): Promise<RemixRightsLookup> {
  const { data: asset, error: assetError } = await supabaseAdmin
    .from("assets")
    .select(
      "id, owner_id, title, content_type, storage_path, thumbnail_path, origin_creator_id, origin_license",
    )
    .eq("id", assetId)
    .maybeSingle();

  if (assetError) return { found: false, error: assetError.message };
  if (!asset) return { found: false };

  const isOwner = asset.owner_id === userId;
  let heldSlugs: Array<string | null | undefined> = [];

  if (!isOwner) {
    const { data: plRows, error: purchasedError } = await supabaseAdmin
      .from("purchased_licenses")
      .select("license_type:license_types(slug)")
      .eq("buyer_id", userId)
      .eq("asset_id", assetId);

    if (purchasedError) throw new Error(purchasedError.message);

    heldSlugs = (plRows || []).map((row: { license_type: unknown }) => {
      const lt = row.license_type as { slug?: string } | Array<{ slug?: string }> | null;
      return Array.isArray(lt) ? lt[0]?.slug : lt?.slug;
    });
  }

  return {
    found: true,
    asset: asset as RemixSourceAsset,
    rights: remixRightsFor(isOwner, strongestLicense(heldSlugs), asset.content_type),
  };
}

export type RemixSourceAuthorization =
  | { ok: true }
  | { ok: false; status: number; error: string };

/**
 * Server-side gate for a generation: the caller must have remix rights on the
 * source asset, and the file being sent must belong to that asset or to the
 * caller. Decision Layer hand-offs (`sourceAssetId === "new"`) have no asset
 * row, so only the file ownership rule applies.
 */
export async function authorizeRemixSource(
  userId: string,
  sourceAssetId: unknown,
  sourceUrl: unknown,
): Promise<RemixSourceAuthorization> {
  if (typeof sourceUrl !== "string" || sourceUrl.length === 0) {
    return { ok: false, status: 400, error: "Missing imageUrl parameter" };
  }
  if (typeof sourceAssetId !== "string" || sourceAssetId.length === 0) {
    return { ok: false, status: 400, error: "Missing sourceAssetId parameter" };
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  let sourceAssetPaths: Array<string | null> = [];

  if (sourceAssetId !== DECISION_LAYER_SOURCE_ID) {
    const lookup = await lookupRemixRights(userId, sourceAssetId);
    if (!lookup.found) {
      return lookup.error
        ? { ok: false, status: 500, error: "Could not verify remix rights." }
        : { ok: false, status: 404, error: "Source asset not found." };
    }
    if (!lookup.rights.canRemix) {
      return {
        ok: false,
        status: 403,
        error:
          "Your license does not include remix rights for this asset. A Commercial or Royalty-Free license is required.",
      };
    }
    sourceAssetPaths = [lookup.asset.storage_path, lookup.asset.thumbnail_path];
  }

  const check = checkRemixSource({ sourceUrl, userId, supabaseUrl, sourceAssetPaths });
  return check.ok ? { ok: true } : { ok: false, status: 403, error: check.reason };
}
