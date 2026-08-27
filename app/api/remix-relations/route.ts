import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";

export async function POST(req: NextRequest) {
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

    const { original_asset_id, derived_asset_id } = await req.json();
    if (!original_asset_id || !derived_asset_id) {
      return NextResponse.json(
        { error: "original_asset_id and derived_asset_id are required" },
        { status: 400 },
      );
    }

    const { data: derivedAsset, error: derivedAssetError } = await supabaseAdmin
      .from("assets")
      .select("id, owner_id")
      .eq("id", derived_asset_id)
      .maybeSingle();

    if (derivedAssetError) {
      return NextResponse.json(
        { error: derivedAssetError.message },
        { status: 500 },
      );
    }

    if (!derivedAsset) {
      return NextResponse.json(
        { error: "Derived asset not found" },
        { status: 404 },
      );
    }

    if (derivedAsset.owner_id !== userData.user.id) {
      return NextResponse.json(
        { error: "You do not own the derived asset" },
        { status: 403 },
      );
    }

    const { data: existingRelation, error: existingRelationError } =
      await supabaseAdmin
        .from("remix_relations")
        .select("original_asset_id, derived_asset_id")
        .eq("original_asset_id", original_asset_id)
        .eq("derived_asset_id", derived_asset_id)
        .maybeSingle();

    if (existingRelationError) {
      return NextResponse.json(
        { error: existingRelationError.message },
        { status: 500 },
      );
    }

    if (existingRelation) {
      return NextResponse.json({ success: true, duplicate: true });
    }

    const { error: relationError } = await supabaseAdmin
      .from("remix_relations")
      .insert({
        original_asset_id,
        derived_asset_id,
      });

    if (relationError) {
      return NextResponse.json(
        { error: relationError.message },
        { status: 500 },
      );
    }

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to create remix relation",
      },
      { status: 500 },
    );
  }
}
