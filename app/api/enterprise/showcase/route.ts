import { NextResponse } from "next/server";
import { publicShowcaseView } from "@/lib/enterprise/showcase";

/** GET /api/enterprise/showcase — the Enterprise page's clients, stories, numbers and finished videos (public). */
export async function GET() {
  try {
    return NextResponse.json(await publicShowcaseView(), { headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600" } });
  } catch (error) {
    console.error("[enterprise/showcase]", error);
    return NextResponse.json({ clients: [], stories: [], metrics: [], videos: [] });
  }
}
