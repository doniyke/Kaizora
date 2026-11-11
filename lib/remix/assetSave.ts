import { supabaseAdmin } from "@/lib/supabaseServer";

/**
 * Locks a newly saved remix to the Commercial license (the only license a
 * Commercial-derived asset may carry). Shared by both remix save paths.
 */
export async function ensureCommercialLicense(assetId: string) {
  const { data: licenseType, error: licenseTypeError } = await supabaseAdmin
    .from("license_types")
    .select("id")
    .eq("slug", "commercial")
    .eq("is_active", true)
    .single();
  if (licenseTypeError || !licenseType?.id) {
    throw new Error(licenseTypeError?.message || "Missing commercial license type");
  }

  const { error: deleteError } = await supabaseAdmin
    .from("asset_licenses")
    .delete()
    .eq("asset_id", assetId);
  if (deleteError) throw new Error(deleteError.message);

  const { error: insertError } = await supabaseAdmin.from("asset_licenses").insert({
    asset_id: assetId,
    license_type_id: licenseType.id,
    price_override: null,
    is_available: true,
  });
  if (insertError) throw new Error(insertError.message);
}

/** Removes a half-saved remix asset and its file (best effort). */
export async function rollbackSavedAsset(assetId: string | null, storagePath: string | null) {
  if (assetId) {
    await supabaseAdmin.from("remix_relations").delete().eq("derived_asset_id", assetId);
    await supabaseAdmin.from("asset_licenses").delete().eq("asset_id", assetId);
    await supabaseAdmin.from("assets").delete().eq("id", assetId);
  }
  if (storagePath) {
    await supabaseAdmin.storage.from("assets").remove([storagePath]);
  }
}
