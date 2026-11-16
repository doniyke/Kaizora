import { resolveAssetMedia } from "@/lib/assetMedia";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { errorResponse, requireUser } from "@/lib/campaigns/http";
import { listSubjects } from "@/lib/remix/savedSubjects";

/**
 * GET /api/creator/campaign-assets — what the creator can deliver from their
 * KAIZORA work: their own uploads and Remix Studio results built on their
 * own assets, and their saved Elements (characters, products, outfits,
 * places). Remixes of someone else's asset aren't theirs to deliver.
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
    // The Elements library (Charles 2026-11-16: "I don't have access to all my elements when I'm trying to setup campaigns").
    const elements = await listSubjects(caller.userId).catch(() => []);
    return NextResponse.json({
      elements: elements.map((element) => ({ id: element.id, name: element.name, kind: element.kind, photos: element.photos, thumbnail_url: element.thumbnail_url })),
      assets: own.map((asset) => ({
        id: asset.id,
        title: asset.title,
        content_type: asset.content_type,
        is_remix: asset.is_remix === true,
        media: resolveAssetMedia(asset),
        created_at: asset.created_at,
      })),
    });
  } catch (error) {
    return errorResponse(error, "list campaign assets");
  }
}
