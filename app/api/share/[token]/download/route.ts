import { NextRequest, NextResponse } from "next/server";
import { isUuid } from "@/lib/agency/access";
import { openShareDownload } from "@/lib/agency/collections";
import { readShareRequest, SHARE_STATUS_CODES } from "@/lib/agency/shareRequest";

/** POST /api/share/:token/download — { asset_id, password? }: a short-lived URL to the original file. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { visitor, assetId } = await readShareRequest(req);
  if (!isUuid(assetId)) return NextResponse.json({ status: "not_found" }, { status: 404 });

  const result = await openShareDownload(token, assetId, visitor);
  return NextResponse.json(result, {
    status: SHARE_STATUS_CODES[result.status] ?? 400,
    headers: { "Cache-Control": "no-store" },
  });
}
