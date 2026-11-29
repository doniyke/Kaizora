import { NextRequest, NextResponse } from "next/server";
import { requireAgencyAccount } from "@/lib/agency/access";
import { libraryOverview } from "@/lib/agency/library";
import { securitySummary } from "@/lib/enterprise/security";
import { supabaseAdmin } from "@/lib/supabaseServer";

/** GET /api/agency/overview — library totals, the latest imports, and the security summary. */
export async function GET(req: NextRequest) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  const [overview, security, clients] = await Promise.all([
    libraryOverview(auth.userId),
    securitySummary(auth.userId),
    supabaseAdmin
      .from("campaign_brands")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", auth.userId)
      .then(({ count }) => count ?? 0),
  ]);
  return NextResponse.json({ ...overview, security, clients });
}
