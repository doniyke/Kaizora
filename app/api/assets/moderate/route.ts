import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { moderateAndPublish } from "@/lib/assetModeration";
import { serverLog } from "@/lib/debugLogs";
import { listingBlockOf } from "@/lib/remix/listingRules";

// Video frame + audio extraction can take a while — give the scan room.
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization");
    const token = authHeader?.replace("Bearer ", "");
    if (!token) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { data: userData } = await supabaseAdmin.auth.getUser(token);
    if (!userData?.user) return NextResponse.json({ error: "Invalid user" }, { status: 401 });

    const { asset_id } = await req.json();
    if (!asset_id) return NextResponse.json({ error: "asset_id required" }, { status: 400 });

    // Fetch the asset
    const { data: asset, error: assetErr } = await supabaseAdmin
      .from("assets")
      .select("id, owner_id, content_type, storage_path, thumbnail_path, title, description, remix_data")
      .eq("id", asset_id)
      .single();

    if (assetErr || !asset) {
      return NextResponse.json({ error: "Asset not found" }, { status: 404 });
    }

    // Only owner can trigger moderation (or it's called server-side)
    if (asset.owner_id !== userData.user.id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // A remix whose references don't allow resale is never published.
    const block = listingBlockOf(asset.remix_data);
    if (block.blocked) {
      return NextResponse.json(
        { error: "This remix can't be listed on the marketplace.", reasons: block.reasons, listingBlocked: true },
        { status: 422 },
      );
    }

    // Run AI moderation, then publish or flag
    const outcome = await moderateAndPublish(asset, userData.user.id);
    return NextResponse.json(outcome);
  } catch (e: any) {
    serverLog("KAIZORA_LOG_API_ASSET_MODERATION", "error", "[assets/moderate] failed", {
      message: e?.message,
      stack: e?.stack,
    });
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
