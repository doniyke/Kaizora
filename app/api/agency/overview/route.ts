import { NextRequest, NextResponse } from "next/server";
import { requireAgencyAccount } from "@/lib/agency/access";
import { libraryOverview } from "@/lib/agency/library";

/** GET /api/agency/overview — library totals and the latest imports. */
export async function GET(req: NextRequest) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  return NextResponse.json(await libraryOverview(auth.userId));
}
