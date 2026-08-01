import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const token = req.headers.get("authorization")?.replace("Bearer ", "");

    let requesterId: string | null = null;
    if (token) {
      const { data: userData } = await supabaseAdmin.auth.getUser(token);
      requesterId = userData?.user?.id ?? null;
    }

    const { data: asset, error: assetError } = await supabaseAdmin
      .from("assets")
      .select("id, owner_id, is_public")
      .eq("id", id)
      .maybeSingle();

    if (assetError || !asset) {
      return NextResponse.json({ error: "Asset not found" }, { status: 404 });
    }

    const canViewLicenses =
      asset.is_public === true || requesterId === asset.owner_id;

    if (!canViewLicenses) {
      return NextResponse.json(
        { error: "Asset not found or not public" },
        { status: 404 },
      );
    }

    const { data: licenses, error: licensesError } = await supabaseAdmin
      .from("asset_licenses")
      .select(
        `
          id,
          asset_id,
          license_type_id,
          price_override,
          is_available
        `,
      )
      .eq("asset_id", id)
      .eq("is_available", true);

    if (licensesError) {
      return NextResponse.json(
        { error: licensesError.message },
        { status: 500 },
      );
    }

    const licenseTypeIds = Array.from(
      new Set((licenses || []).map((license) => license.license_type_id).filter(Boolean)),
    );

    const { data: licenseTypes, error: licenseTypesError } = licenseTypeIds.length
      ? await supabaseAdmin
          .from("license_types")
          .select("*")
          .in("id", licenseTypeIds)
      : { data: [], error: null };

    if (licenseTypesError) {
      return NextResponse.json(
        { error: licenseTypesError.message },
        { status: 500 },
      );
    }

    const licenseTypeMap = new Map(
      (licenseTypes || []).map((licenseType) => [licenseType.id, licenseType]),
    );

    const hydratedLicenses = (licenses || []).map((license) => ({
      ...license,
      license_type: licenseTypeMap.get(license.license_type_id) || null,
    }));

    return NextResponse.json({ licenses: hydratedLicenses });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to load asset licenses",
      },
      { status: 500 },
    );
  }
}
