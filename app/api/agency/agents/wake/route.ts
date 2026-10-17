import { NextRequest, NextResponse } from "next/server";
import { requireAgencyAccount } from "@/lib/agency/access";
import { kickWorker } from "@/lib/agency/kick";

/**
 * POST /api/agency/agents/wake — start the agents now rather than at the
 * scheduler's next minute. Harmless to press twice: the worker caps how
 * many jobs run at once.
 */
export async function POST(req: NextRequest) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  kickWorker();
  return NextResponse.json({ ok: true });
}
