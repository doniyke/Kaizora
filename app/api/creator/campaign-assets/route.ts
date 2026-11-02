import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { errorResponse, requireUser } from "@/lib/campaigns/http";

/**
 * GET /api/creator/campaign-assets — what the creator can deliver from their
 * KAIZORA work: their own uploads and Remix Studio results built on their
 * own assets. Remixes of someone else's asset aren't theirs to deliver.
 */
export async function GET(req: Request) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  try {
    const { data } = await supabaseAdmin
      .from("assets")
      .select("id, title, content_type, thumbnail_path, storage_path, is_remix, origin_creator_id, root_creator_id, upstream_royalty_required, created_at")
      .eq("owner_id", caller.userId)
      .in("content_type", ["image", "video", "audio"])
      .order("created_at", { ascending: false })
      .limit(120);
    const own = (data ?? []).filter(
      (asset) =>
        asset.storage_path &&
        asset.upstream_royalty_required !== true &&
        (!asset.root_creator_id || asset.root_creator_id === caller.userId) &&
        (!asset.origin_creator_id || asset.origin_creator_id === caller.userId),
    );
    return NextResponse.json({
      assets: own.map((asset) => ({
        id: asset.id,
        title: asset.title,
        content_type: asset.content_type,
        is_remix: asset.is_remix === true,
        image_url: asset.thumbnail_path || asset.content_type === "image"
          ? `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/assets/${asset.thumbnail_path || asset.storage_path}`
          : null,
        created_at: asset.created_at,
      })),
    });
  } catch (error) {
    return errorResponse(error, "list campaign assets");
  }
}
