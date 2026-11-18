import { NextResponse } from "next/server";
import { loadOwnedCampaign } from "@/lib/campaigns/data";
import { badRequest, errorResponse, notFound, readBody, requireUser, text, validId } from "@/lib/campaigns/http";
import { startRemixRun, submitRemixRun } from "@/lib/campaigns/remix";
import { REMIX_INSTRUCTION_MAX } from "@/lib/campaigns/remixRules";

type Params = { params: Promise<{ id: string }> };

// The Remix Studio agent reads the files and plans before it answers.
export const maxDuration = 300;

/**
 * POST /api/campaigns/:id/remix — the brand's own Remix Studio agent, on a
 * campaign made without a creator.
 *   { action: "start", deliverable_id, asset_ids, instruction?, spend_limit }  → the agent makes it
 *   { action: "send", run_id }                                                 → send a finished result for review
 */
export async function POST(req: Request, { params }: Params) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { id } = await params;
  if (!validId(id)) return notFound();
  const body = await readBody(req);
  try {
    const campaign = await loadOwnedCampaign(caller.userId, id);
    if (!campaign) return notFound("Campaign not found.");
    switch (body.action) {
      case "start": {
        const deliverableId = String(body.deliverable_id ?? "");
        if (!validId(deliverableId)) return badRequest("Choose a deliverable.");
        const run = await startRemixRun(campaign, caller.userId, {
          deliverableId,
          assetIds: body.asset_ids,
          subjectIds: body.subject_ids,
          instruction: text(body.instruction, REMIX_INSTRUCTION_MAX),
          spendLimit: body.spend_limit,
          autoSubmit: true,
        });
        return NextResponse.json({ run });
      }
      case "send":
        if (!validId(String(body.run_id ?? ""))) return badRequest("Choose a result.");
        return NextResponse.json({ run: await submitRemixRun(campaign, caller.userId, String(body.run_id)) });
      default:
        return badRequest("Unknown action.");
    }
  } catch (error) {
    return errorResponse(error, `campaign remix ${String(body.action)}`);
  }
}
