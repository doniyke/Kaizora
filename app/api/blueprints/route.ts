import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import {
  hasBlueprintContent,
  normalizeBlueprintSteps,
  type BlueprintStep,
} from "@/lib/blueprints";
import {
  loadBlueprintForViewer,
  userIdFromRequest,
} from "@/lib/blueprintAccess";

/**
 * GET /api/blueprints?asset_id=…  |  ?bundle_id=…
 *
 * The blueprint hanging off a listing, shaped for whoever is asking — full
 * steps for the creator and entitled buyers, titles only for everyone else.
 */
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const assetId = searchParams.get("asset_id");
    const bundleId = searchParams.get("bundle_id");

    if (!assetId && !bundleId) {
      return NextResponse.json(
        { error: "asset_id or bundle_id is required" },
        { status: 400 },
      );
    }

    const userId = await userIdFromRequest(req.headers.get("authorization"));

    const query = supabaseAdmin.from("blueprints").select("id");
    const { data: row } = assetId
      ? await query.eq("asset_id", assetId).maybeSingle()
      : await query.eq("bundle_id", bundleId as string).maybeSingle();

    if (!row) return NextResponse.json({ blueprint: null });

    const blueprint = await loadBlueprintForViewer(row.id, userId);
    return NextResponse.json({ blueprint });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

/**
 * POST /api/blueprints — attach a blueprint to an asset or bundle the caller
 * owns. Steps land in a second insert, so the row is created unpublished and
 * flipped afterwards: the publish trigger needs the steps to already exist.
 */
export async function POST(req: NextRequest) {
  try {
    const userId = await userIdFromRequest(req.headers.get("authorization"));
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const {
      asset_id,
      bundle_id,
      title,
      summary,
      access_mode,
      price_cents,
      difficulty,
      estimated_minutes,
      tools,
      file_path,
      file_name,
      file_size,
      is_published,
      steps,
    } = body as Record<string, any>;

    if (!title?.trim()) {
      return NextResponse.json({ error: "Title is required" }, { status: 400 });
    }

    if (Boolean(asset_id) === Boolean(bundle_id)) {
      return NextResponse.json(
        { error: "Provide exactly one of asset_id or bundle_id" },
        { status: 400 },
      );
    }

    const ownsParent = await callerOwnsParent(userId, asset_id, bundle_id);
    if (!ownsParent) {
      return NextResponse.json(
        { error: "That listing is not yours" },
        { status: 403 },
      );
    }

    const normalizedSteps = normalizeBlueprintSteps(
      (steps || []) as BlueprintStep[],
    );
    const publish = !!is_published;

    if (publish && !hasBlueprintContent({ steps: normalizedSteps, file_path })) {
      return NextResponse.json(
        { error: "Add at least one step or a file before publishing" },
        { status: 400 },
      );
    }

    const paid = access_mode === "paid";
    const priceCents = paid ? Math.max(0, Math.round(Number(price_cents) || 0)) : 0;

    if (paid && priceCents <= 0) {
      return NextResponse.json(
        { error: "A paid blueprint needs a price" },
        { status: 400 },
      );
    }

    const { data: blueprint, error } = await supabaseAdmin
      .from("blueprints")
      .insert({
        creator_id: userId,
        asset_id: asset_id || null,
        bundle_id: bundle_id || null,
        title: title.trim(),
        summary: summary?.trim() || null,
        access_mode: paid ? "paid" : "included",
        price_cents: priceCents,
        difficulty: difficulty || null,
        estimated_minutes: estimated_minutes ? Number(estimated_minutes) : null,
        tools: Array.isArray(tools) && tools.length > 0 ? tools : null,
        file_path: file_path || null,
        file_name: file_name || null,
        file_size: file_size ? Number(file_size) : null,
        is_published: false,
      })
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    if (normalizedSteps.length > 0) {
      const { error: stepError } = await supabaseAdmin
        .from("blueprint_steps")
        .insert(
          normalizedSteps.map((step) => ({
            blueprint_id: blueprint.id,
            position: step.position,
            title: step.title,
            body: step.body,
            prompt_text: step.prompt_text,
            tool_name: step.tool_name,
            attachment_path: step.attachment_path || null,
            attachment_name: step.attachment_name || null,
            attachment_type: step.attachment_type || null,
          })),
        );

      if (stepError) {
        await supabaseAdmin.from("blueprints").delete().eq("id", blueprint.id);
        return NextResponse.json({ error: stepError.message }, { status: 500 });
      }
    }

    if (publish) {
      const { error: publishError } = await supabaseAdmin
        .from("blueprints")
        .update({ is_published: true })
        .eq("id", blueprint.id);

      if (publishError) {
        return NextResponse.json(
          { error: publishError.message },
          { status: 500 },
        );
      }
    }

    const saved = await loadBlueprintForViewer(blueprint.id, userId);
    return NextResponse.json({ blueprint: saved });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

async function callerOwnsParent(
  userId: string,
  assetId?: string | null,
  bundleId?: string | null,
) {
  if (assetId) {
    const { data } = await supabaseAdmin
      .from("assets")
      .select("id")
      .eq("id", assetId)
      .eq("owner_id", userId)
      .maybeSingle();
    return !!data;
  }

  const { data } = await supabaseAdmin
    .from("bundles")
    .select("id")
    .eq("id", bundleId as string)
    .eq("creator_id", userId)
    .maybeSingle();
  return !!data;
}
