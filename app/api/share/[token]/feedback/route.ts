import { NextRequest, NextResponse } from "next/server";
import { SHARE_STATUS_CODES } from "@/lib/agency/shareRequest";
import { submitShareFeedback } from "@/lib/enterprise/shareFeedback";

/**
 * POST /api/share/:token/feedback — { password?, name, email?, kind: comment | approved | changes_requested,
 * body?, asset_id? }. A client's note on a review link that takes feedback; no account needed.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const result = await submitShareFeedback(
    token,
    {
      password: typeof body.password === "string" ? body.password.slice(0, 200) : null,
      ip: forwarded || req.headers.get("x-real-ip") || null,
      userAgent: req.headers.get("user-agent"),
    },
    body,
  );
  const status = result.status === "bad_request" ? 400 : result.status === "error" ? 500 : SHARE_STATUS_CODES[result.status] ?? 400;
  return NextResponse.json(result, { status, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
}
