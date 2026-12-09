import { after, NextRequest, NextResponse } from "next/server";
import { pilotFeatureProblem } from "@/lib/enterprise/pilotRules";
import { requireAgencyAccount } from "@/lib/agency/access";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { getClientRecord } from "@/lib/enterprise/clients";
import { clientErrorResponse, clientLimitedRefusal, clientNotFound } from "@/lib/enterprise/http";
import { listLocalizations, runLocalization, startLocalization } from "@/lib/enterprise/localize";

type Params = { params: Promise<{ clientId: string }> };

/** GET /api/agency/clients/:id/localize — this client's recent localizations and their progress. */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req, "view");
  if (!auth.ok) return auth.response;
  if (auth.actor.clientScope.limited) return clientLimitedRefusal();
  const { clientId } = await params;
  const client = await getClientRecord(auth.userId, clientId);
  if (!client) return clientNotFound();
  return NextResponse.json({ localizations: await listLocalizations(auth.userId, client.name) });
}

/**
 * POST /api/agency/clients/:id/localize — { languages, campaign?, voice_consent: true } to start; or
 * { resume: "<localization id>" } to carry on one a restart interrupted. Dubs run in the background.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireAgencyAccount(req, "edit");
  if (!auth.ok) return auth.response;
  if (auth.actor.clientScope.limited) return clientLimitedRefusal();
  // A paid pilot's tier (pilotRules.ts): localizing whole campaigns comes with Pro.
  const tierProblem = pilotFeatureProblem(auth.account, "localize");
  if (tierProblem) return NextResponse.json({ error: tierProblem, code: "PILOT_TIER" }, { status: 403 });
  const { clientId } = await params;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  try {
    if (typeof body.resume === "string") {
      // Only this workspace's own localizations.
      const { data: batch } = await supabaseAdmin.from("enterprise_localizations").select("id").eq("id", body.resume).eq("owner_id", auth.userId).maybeSingle();
      if (!batch) return NextResponse.json({ error: "Localization not found." }, { status: 404 });
      after(() => runLocalization(batch.id as string));
      return NextResponse.json({ ok: true });
    }
    const started = await startLocalization(auth.actor, clientId, body, req);
    after(() => runLocalization(started.id));
    return NextResponse.json(started, { status: 201 });
  } catch (error) {
    return clientErrorResponse(error, "start the localization");
  }
}
