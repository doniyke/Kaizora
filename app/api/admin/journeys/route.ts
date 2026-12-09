import { NextResponse } from "next/server";
import { requireSuperadmin } from "@/lib/superadminServer";
import { JOURNEY_PERIODS, loadJourneyReport } from "@/lib/analytics/journeys";
import type { Audience } from "@/lib/analytics/journeyRules";

const AUDIENCES: Audience[] = ["all", "visitors", "creators", "businesses"];

/** GET /api/admin/journeys?days=7&audience=all — the User journeys report for the superadmin. */
export async function GET(req: Request) {
  const refused = await requireSuperadmin(req);
  if (refused) return refused;
  const params = new URL(req.url).searchParams;
  const daysParam = Number(params.get("days"));
  const days = (JOURNEY_PERIODS as readonly number[]).includes(daysParam) ? daysParam : 7;
  const audienceParam = params.get("audience") as Audience | null;
  const audience = audienceParam && AUDIENCES.includes(audienceParam) ? audienceParam : "all";
  try {
    return NextResponse.json(await loadJourneyReport(days, audience));
  } catch (error) {
    console.error("[admin/journeys]", error);
    return NextResponse.json({ error: "Couldn't load the journeys. Please try again." }, { status: 500 });
  }
}
