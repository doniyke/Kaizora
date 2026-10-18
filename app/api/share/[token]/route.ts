import { NextRequest, NextResponse } from "next/server";
import { openShareLink } from "@/lib/agency/collections";
import { readShareRequest, SHARE_STATUS_CODES } from "@/lib/agency/shareRequest";

/**
 * POST /api/share/:token — { password? }. A client opening a private link:
 * no Kaizora account needed. POST so the password never sits in a URL.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { visitor } = await readShareRequest(req);
  const result = await openShareLink(token, visitor);
  return NextResponse.json(result, {
    status: SHARE_STATUS_CODES[result.status] ?? 400,
    headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
  });
}
