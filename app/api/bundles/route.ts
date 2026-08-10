import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { resolveAssetMedia } from "@/lib/assetMedia";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const creator_id = searchParams.get("creator_id");

    let query = supabaseAdmin
      .from("bundles")
      .select("*")
      .eq("is_public", true)
      .order("created_at", { ascending: false })
      .limit(50);

    if (creator_id) query = query.eq("creator_id", creator_id) as any;

    const { data: bundles, error } = await query;
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    if (!bundles || bundles.length === 0) {
      return NextResponse.json({ bundles: [] });
    }

    // Fetch first 4 assets for each bundle (for collage). A bundle mixing a
    // video with an image needs the content type carried through — flattening
    // to bare URLs left the client rendering an .mp4 inside an <img>.
    const enriched = await Promise.all(
      bundles.map(async (bundle) => {
        const first4: string[] = (bundle.asset_ids || []).slice(0, 4);
        if (first4.length === 0) return { ...bundle, collage_items: [] };

        const { data: assets } = await supabaseAdmin
          .from("assets")
          .select("id, thumbnail_path, storage_path, content_type")
          .in("id", first4);

        // `in` doesn't preserve the requested order, so restore the bundle's.
        const byId = new Map((assets || []).map((a) => [a.id, a]));
        const collage_items = first4
          .map((id) => resolveAssetMedia(byId.get(id) as any))
          .filter((media) => media.kind !== "none");

        return { ...bundle, collage_items };
      })
    );

    return NextResponse.json({ bundles: enriched });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
