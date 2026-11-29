import { NextRequest, NextResponse } from "next/server";
import { requireAgencyAccount } from "@/lib/agency/access";
import { getBalance } from "@/lib/credits";

/** GET /api/agency/credits — the workspace's credit balance, for teammates working in its Studio and Campaigns. */
export async function GET(req: NextRequest) {
  const auth = await requireAgencyAccount(req, "edit");
  if (!auth.ok) return auth.response;
  return NextResponse.json({ balance: await getBalance(auth.userId) }, { headers: { "Cache-Control": "no-store" } });
}
