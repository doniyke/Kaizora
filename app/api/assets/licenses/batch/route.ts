import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";

type BatchPriceRow = {
  asset_id: string;
  price_cents: number | null;
  license_type: string | null;
};

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const assetIds = Array.from(
      new Set(
        Array.isArray(body?.assetIds)
          ? body.assetIds.filter(
              (assetId: unknown): assetId is string =>
                typeof assetId === "string" && assetId.trim().length > 0,
            )
          : [],
      ),
    );

    if (assetIds.length === 0) {
      return NextResponse.json({ pricing: {} });
    }

    const [{ data: assets, error: assetsError }, { data: licenses, error: licensesError }, { data: licenseTypes, error: licenseTypesError }] =
      await Promise.all([
        supabaseAdmin
          .from("assets")
          .select("id, price_cents")
          .in("id", assetIds)
          .eq("is_public", true),
        supabaseAdmin
          .from("asset_licenses")
          .select("asset_id, license_type_id, price_override, is_available")
          .in("asset_id", assetIds)
          .eq("is_available", true),
        supabaseAdmin
          .from("license_types")
          .select("id, slug, price_multiplier")
          .eq("is_active", true),
      ]);

    if (assetsError || licensesError || licenseTypesError) {
      return NextResponse.json(
        {
          error:
            assetsError?.message ||
            licensesError?.message ||
            licenseTypesError?.message ||
            "Failed to load asset pricing",
        },
        { status: 500 },
      );
    }

    const licenseTypesById = new Map(
      (licenseTypes || []).map((licenseType: any) => [licenseType.id, licenseType]),
    );

    const pricingByAssetId: Record<string, BatchPriceRow> = {};

    for (const asset of assets || []) {
      const assetLicenses = (licenses || []).filter(
        (license: any) => license.asset_id === asset.id && license.is_available,
      );

      const pricedLicenses = assetLicenses
        .map((license: any) => {
          const licenseType = license.license_type_id
            ? licenseTypesById.get(license.license_type_id)
            : null;
          const multiplier = Number(licenseType?.price_multiplier ?? 1);
          const priceCents =
            license.price_override ??
            Math.round(
              Number(asset.price_cents ?? 0) *
                (Number.isFinite(multiplier) ? multiplier : 1),
            );

          return {
            price_cents: Number.isFinite(priceCents) ? priceCents : null,
            license_type:
              typeof licenseType?.slug === "string" ? licenseType.slug : null,
          };
        })
        .filter((license) => license.price_cents !== null);

      if (pricedLicenses.length === 0) {
        pricingByAssetId[asset.id] = {
          asset_id: asset.id,
          price_cents:
            typeof asset.price_cents === "number" ? asset.price_cents : null,
          license_type: null,
        };
        continue;
      }

      const cheapest = pricedLicenses.reduce((prev, curr) =>
        (curr.price_cents ?? 0) < (prev.price_cents ?? 0) ? curr : prev,
      );

      pricingByAssetId[asset.id] = {
        asset_id: asset.id,
        price_cents: cheapest.price_cents,
        license_type: cheapest.license_type,
      };
    }

    return NextResponse.json({ pricing: pricingByAssetId });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to load asset pricing",
      },
      { status: 500 },
    );
  }
}
