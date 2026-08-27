import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import {
  HISTORY_LIST_COLUMNS,
  userIdFromAuthHeader,
  type DecisionLayerHistoryEntry,
} from "@/lib/decisionLayerHistory";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

/**
 * GET /api/decision-layer/history
 *
 * The overview list: newest first, one page at a time, with no floor on how far
 * back it goes. Paging is keyset on `created_at` rather than an offset so that
 * an evaluation finishing mid-scroll can't shift the page boundary and make an
 * entry appear twice or vanish.
 *
 * Query params:
 *   limit  — page size, capped at 50
 *   before — ISO timestamp cursor; returns entries strictly older than it
 *   media  — image | video | audio | text
 *   q      — substring match on the content name
 */
export async function GET(req: NextRequest) {
  try {
    const userId = await userIdFromAuthHeader(req.headers.get("authorization"));
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const requestedLimit = Number(searchParams.get("limit"));
    const limit = Number.isFinite(requestedLimit)
      ? Math.min(Math.max(Math.trunc(requestedLimit), 1), MAX_LIMIT)
      : DEFAULT_LIMIT;

    const before = searchParams.get("before");
    const media = searchParams.get("media");
    const search = searchParams.get("q")?.trim();

    let query = supabaseAdmin
      .from("decision_layer_evaluations")
      .select(HISTORY_LIST_COLUMNS)
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      // One extra row answers "is there another page?" without a count query.
      .limit(limit + 1);

    if (before) {
      const cursor = new Date(before);
      if (Number.isNaN(cursor.getTime())) {
        return NextResponse.json(
          { error: "before must be an ISO timestamp" },
          { status: 400 },
        );
      }
      query = query.lt("created_at", cursor.toISOString());
    }

    if (media && ["image", "video", "audio", "text"].includes(media)) {
      query = query.eq("media_type", media);
    }

    if (search) {
      // Escape the PostgREST pattern wildcards so a literal % or _ in a
      // filename searches for itself.
      query = query.ilike(
        "content_name",
        `%${search.replace(/[%_]/g, (char) => `\\${char}`)}%`,
      );
    }

    const { data, error } = await query;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const rows = (data ?? []) as unknown as DecisionLayerHistoryEntry[];
    const hasMore = rows.length > limit;
    const entries = hasMore ? rows.slice(0, limit) : rows;

    return NextResponse.json({
      entries,
      nextCursor: hasMore ? entries[entries.length - 1].created_at : null,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Unexpected error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
