import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import {
  isEvaluationId,
  loadHistoryDetail,
  userIdFromAuthHeader,
} from "@/lib/decisionLayerHistory";

/**
 * GET /api/decision-layer/history/[id]
 *
 * One saved evaluation in full — the stored payload is returned as it was
 * written, so the entry renders the same analysis the creator saw on the day.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const userId = await userIdFromAuthHeader(req.headers.get("authorization"));
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;
    const entry = await loadHistoryDetail(id, userId);

    if (!entry) {
      return NextResponse.json({ error: "Evaluation not found" }, { status: 404 });
    }

    return NextResponse.json({ entry });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Unexpected error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * DELETE /api/decision-layer/history/[id]
 *
 * Drops one entry from the creator's history. Scoped by user_id as well as id,
 * so a guessed id deletes nothing.
 */
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const userId = await userIdFromAuthHeader(req.headers.get("authorization"));
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;
    if (!isEvaluationId(id)) {
      return NextResponse.json({ error: "Evaluation not found" }, { status: 404 });
    }

    const { data, error } = await supabaseAdmin
      .from("decision_layer_evaluations")
      .delete()
      .eq("id", id)
      .eq("user_id", userId)
      .select("id")
      .maybeSingle();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    if (!data) {
      return NextResponse.json({ error: "Evaluation not found" }, { status: 404 });
    }

    return NextResponse.json({ deleted: data.id });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Unexpected error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
