// Who a Decision Layer run is for. A signed-in run must come from that person's own session (the form's
// userId is checked against the bearer token, so nobody runs, or spends credits, as someone else).
// A run for an Enterprise client (client_id) is the workspace's: charged to it, filed under the client,
// and judged against the client's brand kit. Anonymous runs (the landing page's free try) are unchanged.

import { NextResponse } from "next/server";
import { getClientRecord } from "@/lib/enterprise/clients";
import { brandBriefFor } from "@/lib/enterprise/brandForAgents";
import { clientAllowed } from "@/lib/enterprise/http";
import { can } from "@/lib/enterprise/teamRules";
import { WORKSPACE_HEADER, policyRefusal, refusalResponse, resolveWorkspace, sessionUser } from "@/lib/enterprise/workspace";

export type DecisionLayerCaller =
  | { ok: true; userId: string; clientName: string | null; brand: string | null }
  | { ok: false; response: NextResponse };

export async function decisionLayerCaller(req: Request, formData: FormData): Promise<DecisionLayerCaller> {
  const claimed = (formData.get("userId") as string | null) || "anonymous";
  const session = await sessionUser(req);
  if (claimed === "anonymous" && !session) return { ok: true, userId: "anonymous", clientName: null, brand: null };
  if (!session || (claimed !== "anonymous" && session.id !== claimed)) {
    return { ok: false, response: NextResponse.json({ error: "Your session has expired. Sign in again to run the Decision Layer." }, { status: 401 }) };
  }

  const clientId = formData.get("client_id");
  if (typeof clientId !== "string" || !clientId) return { ok: true, userId: session.id, clientName: null, brand: null };

  const workspace = await resolveWorkspace(session, req.headers.get(WORKSPACE_HEADER));
  if (!workspace.ok) return { ok: false, response: refusalResponse(workspace) };
  const policy = policyRefusal(workspace.actor, session.token);
  if (policy && !policy.ok) return { ok: false, response: refusalResponse(policy) };
  if (!can(workspace.actor.role, "edit")) {
    return { ok: false, response: NextResponse.json({ error: "Your role can't run the Decision Layer for this workspace.", code: "ROLE_FORBIDDEN" }, { status: 403 }) };
  }
  const client = await getClientRecord(workspace.actor.ownerId, clientId);
  if (!client || !clientAllowed(workspace.actor, client.name)) {
    return { ok: false, response: NextResponse.json({ error: "Client not found." }, { status: 404 }) };
  }
  const brand = await brandBriefFor(workspace.actor.ownerId, client.name);
  return { ok: true, userId: workspace.actor.ownerId, clientName: client.name, brand };
}

/** The run's own instructions, with the client's brand kit to judge the work against. */
export function withBrand(customPrompt: string | null, brand: string | null): string | null {
  if (!brand) return customPrompt;
  return [customPrompt, `${brand}\nJudge whether the work is on brand: say where it breaks the guidelines, voice or colors, and how to fix it.`]
    .filter(Boolean)
    .join("\n\n");
}
