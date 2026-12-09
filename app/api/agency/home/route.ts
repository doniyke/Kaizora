import { NextRequest, NextResponse } from "next/server";
import { requireAgencyAccount } from "@/lib/agency/access";
import { homeView } from "@/lib/enterprise/home";

/**
 * GET /api/agency/home — the Enterprise home in one call: campaign progress and milestones, what needs this
 * person (by their role), the agents' latest negotiations with creators' agents, and their latest moves.
 */
export async function GET(req: NextRequest) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  try {
    return NextResponse.json(await homeView(auth.actor));
  } catch (error) {
    console.error("[agency/home]", error);
    return NextResponse.json({ error: "Couldn't load your home page. Please try again." }, { status: 500 });
  }
}
