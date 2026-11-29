import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { requireAgencyAccount } from "@/lib/agency/access";
import { cleanSteps, stepsFrom } from "@/lib/enterprise/approvalRules";
import { logActivity, requestIp } from "@/lib/enterprise/activity";

/** GET /api/agency/approvals/steps?client= — the workspace's approval chain, or a client's own. */
export async function GET(req: NextRequest) {
  const auth = await requireAgencyAccount(req, "view");
  if (!auth.ok) return auth.response;
  const client = req.nextUrl.searchParams.get("client");
  if (client) {
    const { data } = await supabaseAdmin.from("campaign_brands").select("approval_steps").eq("owner_id", auth.userId).eq("name", client).limit(1).maybeSingle();
    return NextResponse.json({ steps: data?.approval_steps ? stepsFrom(data.approval_steps) : null, workspace: stepsFrom(auth.account.approval_steps) });
  }
  return NextResponse.json({ steps: stepsFrom(auth.account.approval_steps) });
}

/** PUT /api/agency/approvals/steps — { steps, client? }: the chain (admins). A client with steps: null goes back to the workspace's. */
export async function PUT(req: NextRequest) {
  const auth = await requireAgencyAccount(req, "manage");
  if (!auth.ok) return auth.response;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const client = typeof body.client === "string" ? body.client : null;
  let steps = null;
  if (!(client && body.steps === null)) {
    const cleaned = cleanSteps(body.steps);
    if (!cleaned.ok) return NextResponse.json({ error: cleaned.error }, { status: 400 });
    steps = cleaned.steps;
  }
  const { error } = client
    ? await supabaseAdmin.from("campaign_brands").update({ approval_steps: steps }).eq("owner_id", auth.userId).eq("name", client)
    : await supabaseAdmin.from("agency_accounts").update({ approval_steps: steps }).eq("user_id", auth.userId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  await logActivity(auth.userId, { id: auth.actor.userId, label: auth.actor.label }, {
    action: "settings.changed",
    client,
    detail: { summary: `approval steps${client ? ` for ${client}` : ""}: ${steps ? steps.map((s) => s.name).join(" → ") : "the workspace's"}` },
    ip: requestIp(req),
  });
  return NextResponse.json({ steps });
}
