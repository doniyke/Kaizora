import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { normalizeLicenseSlug } from "@/lib/licenses";
import {
  validateAssetLicenseChange,
  type AssetLineageRecord,
  type LicenseTypeRecord,
} from "@/lib/licenseEnforcement";

async function syncOriginalAssetLineageLicense(args: {
  assetId: string;
  ownerId: string;
  originCreatorId?: string | null;
  licenseSlug: string;
}) {
  const normalizedLicense = normalizeLicenseSlug(args.licenseSlug);
  if (!normalizedLicense) return;

  const isOriginalAsset =
    !args.originCreatorId || args.originCreatorId === args.ownerId;
  if (!isOriginalAsset) return;

  await supabaseAdmin
    .from("assets")
    .update({
      origin_creator_id: args.originCreatorId || args.ownerId,
      origin_license: normalizedLicense === "commercial" ? "commercial" : null,
    })
    .eq("id", args.assetId);
}

export async function POST(req: NextRequest) {
  try {
    const token = req.headers.get("authorization")?.replace("Bearer ", "");
    if (!token) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: userData } = await supabaseAdmin.auth.getUser(token);
    if (!userData?.user) {
      return NextResponse.json({ error: "Invalid user" }, { status: 401 });
    }

    const { asset_id, license_slug, is_available = true } = await req.json();

    if (!asset_id || !license_slug) {
      return NextResponse.json(
        { error: "asset_id and license_slug are required" },
        { status: 400 },
      );
    }

    const { data: asset } = await supabaseAdmin
      .from("assets")
      .select(
        "id, owner_id, origin_creator_id, origin_license, root_asset_id, root_creator_id, upstream_royalty_required",
      )
      .eq("id", asset_id)
      .maybeSingle();

    if (!asset) {
      return NextResponse.json({ error: "Asset not found" }, { status: 404 });
    }

    if (asset.owner_id !== userData.user.id) {
      return NextResponse.json(
        { error: "You do not own this asset" },
        { status: 403 },
      );
    }

    const { data: licenseType } = await supabaseAdmin
      .from("license_types")
      .select("id, slug, preserves_upstream_royalty")
      .eq("slug", String(license_slug).toLowerCase().trim())
      .maybeSingle();

    if (!licenseType?.id) {
      return NextResponse.json(
        { error: "Selected license is not available. Choose another license." },
        { status: 400 },
      );
    }

    const validation = validateAssetLicenseChange({
      asset: asset as AssetLineageRecord,
      requestedLicense: licenseType as LicenseTypeRecord,
    });

    if (!validation.allowed) {
      return NextResponse.json(
        { error: validation.error },
        { status: 409 },
      );
    }

    const { data: existing } = await supabaseAdmin
      .from("asset_licenses")
      .select("id, is_available")
      .eq("asset_id", asset_id)
      .eq("license_type_id", licenseType.id)
      .maybeSingle();

    if (existing) {
      if (existing.is_available !== Boolean(is_available)) {
        const { error: updateError } = await supabaseAdmin
          .from("asset_licenses")
          .update({ is_available: Boolean(is_available) })
          .eq("id", existing.id);

        if (updateError) {
          return NextResponse.json(
            { error: updateError.message },
            { status: 500 },
          );
        }
      }

      await syncOriginalAssetLineageLicense({
        assetId: asset.id,
        ownerId: asset.owner_id,
        originCreatorId: asset.origin_creator_id,
        licenseSlug: license_slug,
      });

      return NextResponse.json({ success: true, id: existing.id });
    }

    const { data: inserted, error: insertError } = await supabaseAdmin
      .from("asset_licenses")
      .insert({
        asset_id,
        license_type_id: licenseType.id,
        price_override: null,
        is_available: Boolean(is_available),
      })
      .select("id")
      .single();

    if (insertError) {
      return NextResponse.json({ error: insertError.message }, { status: 500 });
    }

    await syncOriginalAssetLineageLicense({
      assetId: asset.id,
      ownerId: asset.owner_id,
      originCreatorId: asset.origin_creator_id,
      licenseSlug: license_slug,
    });

    return NextResponse.json({ success: true, id: inserted.id });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to upsert asset license",
      },
      { status: 500 },
    );
  }
}
