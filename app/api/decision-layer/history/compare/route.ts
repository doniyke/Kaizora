import { NextRequest, NextResponse } from "next/server";
import { compareEvaluations } from "@/lib/decisionLayerCompare";
import {
  loadHistoryDetail,
  userIdFromAuthHeader,
} from "@/lib/decisionLayerHistory";

/**
 * GET /api/decision-layer/history/compare?a=<id>&b=<id>
 *
 * Two saved evaluations side by side, plus the deltas between them. The diff is
 * computed here rather than in the browser so the comparison view and anything
 * later built on it (an export, a digest email) agree on what "improved" means.
 */
export async function GET(req: NextRequest) {
  try {
    const userId = await userIdFromAuthHeader(req.headers.get("authorization"));
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const a = searchParams.get("a");
    const b = searchParams.get("b");

    if (!a || !b) {
      return NextResponse.json(
        { error: "Two evaluation ids are required: ?a=…&b=…" },
        { status: 400 },
      );
    }

    if (a === b) {
      return NextResponse.json(
        { error: "Pick two different evaluations to compare" },
        { status: 400 },
      );
    }

    const [first, second] = await Promise.all([
      loadHistoryDetail(a, userId),
      loadHistoryDetail(b, userId),
    ]);

    if (!first || !second) {
      return NextResponse.json({ error: "Evaluation not found" }, { status: 404 });
    }

    return NextResponse.json({ comparison: compareEvaluations(first, second) });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Unexpected error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
