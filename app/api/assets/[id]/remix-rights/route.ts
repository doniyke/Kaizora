import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import {
  getLicenseRule,
  normalizeLicenseSlug,
  type LicenseSlug,
} from "@/lib/licenses";

const RANK: Record<LicenseSlug, number> = {
  personal: 0,
  commercial: 1,
  "royalty-free": 2,
};

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const token = req.headers.get("authorization")?.replace("Bearer ", "");
    if (!token) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: userData, error: userError } =
      await supabaseAdmin.auth.getUser(token);

    if (userError || !userData?.user) {
      return NextResponse.json({ error: "Invalid user" }, { status: 401 });
    }

    const { id: assetId } = await params;
    const userId = userData.user.id;

    const { data: asset, error: assetError } = await supabaseAdmin
      .from("assets")
      .select("id, owner_id, content_type")
      .eq("id", assetId)
      .maybeSingle();

    if (assetError || !asset) {
      return NextResponse.json({ error: "Asset not found" }, { status: 404 });
    }

    const isOwner = asset.owner_id === userId;
    let held: LicenseSlug | null = null;

    if (!isOwner) {
      const { data: plRows, error: purchasedError } = await supabaseAdmin
        .from("purchased_licenses")
        .select("license_type:license_types(slug)")
        .eq("buyer_id", userId)
        .eq("asset_id", assetId);

      if (purchasedError) {
        return NextResponse.json(
          { error: purchasedError.message },
          { status: 500 },
        );
      }

      for (const row of plRows || []) {
        const raw = Array.isArray((row as any).license_type)
          ? (row as any).license_type[0]?.slug
          : (row as any).license_type?.slug;
        const slug = normalizeLicenseSlug(raw);
        if (slug && (held === null || RANK[slug] > RANK[held])) {
          held = slug;
        }
      }
    }

    const rule = isOwner ? null : getLicenseRule(held);
    const canRemix = isOwner || !!rule?.canRemix;

    return NextResponse.json({
      assetId,
      userId,
      isOwner,
      heldLicense: held,
      canRemix,
      canTransform: canRemix,
      canAIRegenerate: canRemix,
      canMakeVideo: canRemix && asset.content_type === "image",
    });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to load remix rights",
      },
      { status: 500 },
    );
  }
}
