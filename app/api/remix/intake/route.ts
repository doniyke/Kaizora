import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { receiveRemixRequest } from "@/lib/remix/intake";

// Reads the files (analysis) and lets the agent plan and price before answering.
export const maxDuration = 300;

/**
 * POST /api/remix/intake — an automated request into the Remix Studio
 * (campaigns, Decision Layer, the agent of a creator who just bought an asset).
 *   { origin: "campaign" | "purchase", assetIds: [vault asset id, …], instruction, autoSpendLimit?, quality?, prefs?, title? }
 *   { origin: "decision_layer", decisionLayer: { uploadedAssets, firstPrompt?, remixPlan?, … }, rightsConfirmed: true, … }
 * The creator is the signed-in caller (bearer token); never taken from the body.
 * Answers with the project, what the agent did (`outcome`: started /
 * needs_approval / no_action), the job when one started, and where to follow it.
 * Server code can call receiveRemixRequest() directly instead.
 */
export async function POST(req: NextRequest) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const result = await receiveRemixRequest(auth.userId, body);
    return NextResponse.json({ success: true, ...result }, { status: result.repeated ? 200 : 201 });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
