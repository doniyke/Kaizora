import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { qualityPriceList } from "@/lib/remix/qualityPriceList";

/** GET — credits per quality for a 10 s video and an image request, shown on the switch before anything runs. */
export async function GET(req: NextRequest) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  return NextResponse.json({ success: true, prices: await qualityPriceList() });
}
