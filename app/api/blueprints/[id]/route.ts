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

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const userId = await userIdFromRequest(req.headers.get("authorization"));
    const blueprint = await loadBlueprintForViewer(id, userId);

    if (!blueprint) {
      return NextResponse.json({ error: "Blueprint not found" }, { status: 404 });
    }

    return NextResponse.json({ blueprint });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

/**
 * PATCH /api/blueprints/[id]
 *
 * Steps are replaced wholesale when the payload carries them — the editor
 * hands back the whole list, and reconciling row-by-row would only invent
 * ways for positions to drift.
 *
 * The row is dropped to unpublished first so the publish trigger sees the
 * final step list, never a half-applied one.
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const userId = await userIdFromRequest(req.headers.get("authorization"));
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: existing } = await supabaseAdmin
      .from("blueprints")
      .select("*")
      .eq("id", id)
      .eq("creator_id", userId)
      .maybeSingle();

    if (!existing) {
      return NextResponse.json({ error: "Blueprint not found" }, { status: 404 });
    }

    const body = (await req.json()) as Record<string, any>;
    const steps: BlueprintStep[] | null = Array.isArray(body.steps)
      ? normalizeBlueprintSteps(body.steps)
      : null;

    const filePath =
      body.file_path === undefined ? existing.file_path : body.file_path || null;

    const paid =
      body.access_mode === undefined
        ? existing.access_mode === "paid"
        : body.access_mode === "paid";

    const priceCents = paid
      ? Math.max(
          0,
          Math.round(
            Number(
              body.price_cents === undefined
                ? existing.price_cents
                : body.price_cents,
            ) || 0,
          ),
        )
      : 0;

    if (paid && priceCents <= 0) {
      return NextResponse.json(
        { error: "A paid blueprint needs a price" },
        { status: 400 },
      );
    }

    const publish =
      body.is_published === undefined ? existing.is_published : !!body.is_published;

    // When steps aren't in the payload, whatever is already stored still counts
    // as content for the publish check.
    const effectiveSteps =
      steps ??
      ((
        await supabaseAdmin
          .from("blueprint_steps")
          .select("title")
          .eq("blueprint_id", id)
      ).data as { title: string }[] | null) ??
      [];

    if (publish && !hasBlueprintContent({ steps: effectiveSteps, file_path: filePath })) {
      return NextResponse.json(
        { error: "Add at least one step or a file before publishing" },
        { status: 400 },
      );
    }

    if (body.title !== undefined && !String(body.title).trim()) {
      return NextResponse.json({ error: "Title is required" }, { status: 400 });
    }

    const updates: Record<string, any> = { is_published: false };
    if (body.title !== undefined) updates.title = String(body.title).trim();
    if (body.summary !== undefined) updates.summary = body.summary?.trim() || null;
    if (body.difficulty !== undefined) updates.difficulty = body.difficulty || null;
    if (body.estimated_minutes !== undefined) {
      updates.estimated_minutes = body.estimated_minutes
        ? Number(body.estimated_minutes)
        : null;
    }
    if (body.tools !== undefined) {
      updates.tools =
        Array.isArray(body.tools) && body.tools.length > 0 ? body.tools : null;
    }
    if (body.file_path !== undefined) {
      updates.file_path = filePath;
      updates.file_name = body.file_name || null;
      updates.file_size = body.file_size ? Number(body.file_size) : null;
    }
    updates.access_mode = paid ? "paid" : "included";
    updates.price_cents = priceCents;

    const { error: updateError } = await supabaseAdmin
      .from("blueprints")
      .update(updates)
      .eq("id", id)
      .eq("creator_id", userId);

    if (updateError) {
      return NextResponse.json({ error: updateError.message }, { status: 500 });
    }

    if (steps) {
      await supabaseAdmin.from("blueprint_steps").delete().eq("blueprint_id", id);

      if (steps.length > 0) {
        const { error: stepError } = await supabaseAdmin
          .from("blueprint_steps")
          .insert(
            steps.map((step) => ({
              blueprint_id: id,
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
          return NextResponse.json({ error: stepError.message }, { status: 500 });
        }
      }
    }

    if (publish) {
      const { error: publishError } = await supabaseAdmin
        .from("blueprints")
        .update({ is_published: true })
        .eq("id", id)
        .eq("creator_id", userId);

      if (publishError) {
        return NextResponse.json({ error: publishError.message }, { status: 500 });
      }
    }

    const saved = await loadBlueprintForViewer(id, userId);
    return NextResponse.json({ blueprint: saved });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const userId = await userIdFromRequest(req.headers.get("authorization"));
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Someone paid for these steps — pulling them out from under a buyer is
    // worse than leaving a stale blueprint listed, so unpublish instead.
    const { data: sold } = await supabaseAdmin
      .from("blueprint_purchases")
      .select("id")
      .eq("blueprint_id", id)
      .eq("status", "paid")
      .limit(1);

    if (sold && sold.length > 0) {
      const { error } = await supabaseAdmin
        .from("blueprints")
        .update({ is_published: false })
        .eq("id", id)
        .eq("creator_id", userId);

      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
      }

      return NextResponse.json({ success: true, unpublished: true });
    }

    const { error } = await supabaseAdmin
      .from("blueprints")
      .delete()
      .eq("id", id)
      .eq("creator_id", userId);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
