import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { signedUrl } from "@/lib/agency/storage";
import { DELIVERIES_BUCKET, listDeliverables, loadOwnedCampaign, loadSubmission } from "@/lib/campaigns/data";
import { reviewSubmission, type ReviewDecision } from "@/lib/campaigns/deliveries";
import { CampaignActionError } from "@/lib/campaigns/hiring";
import { reviseRemixRun } from "@/lib/campaigns/remix";
import { productionOf } from "@/lib/campaigns/remixRules";
import { paidForApprovedWork } from "@/lib/campaigns/cancellations";
import { badRequest, errorResponse, notFound, readBody, requireUser, text, validId } from "@/lib/campaigns/http";

type Params = { params: Promise<{ id: string; submissionId: string }> };

// Changes to agent-made work go straight back to the Remix Studio agent, which plans before it answers.
export const maxDuration = 300;

/**
 * GET /api/campaigns/:id/submissions/:submissionId?file=original
 * A download link. The original only once the campaign is delivered and only
 * for the approved version; before that the brand has the watermarked preview.
 */
export async function GET(req: Request, { params }: Params) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { id, submissionId } = await params;
  if (!validId(id) || !validId(submissionId)) return notFound();
  try {
    const campaign = await loadOwnedCampaign(caller.userId, id);
    const submission = await loadSubmission(submissionId);
    if (!campaign || !submission || submission.campaign_id !== campaign.id) return notFound("File not found.");

    const wantsOriginal = new URL(req.url).searchParams.get("file") === "original";
    if (!wantsOriginal) {
      if (!submission.preview_path) return notFound("No preview yet.");
      return NextResponse.json({ url: await signedUrl(submission.preview_path, 3600, DELIVERIES_BUCKET) });
    }

    const deliverable = (await listDeliverables(campaign.id)).find((row) => row.id === submission.deliverable_id);
    // Delivered, or cancelled with the approved work paid for (cancellations.ts): the approved version's original.
    const unlocked = campaign.status === "delivered" || campaign.status === "completed" || (await paidForApprovedWork(campaign));
    const released = unlocked && deliverable?.approved_submission_id === submission.id;
    if (!released) {
      return NextResponse.json({ error: "Originals unlock once you approve the final cut and the payment is released." }, { status: 403 });
    }
    const { data, error } = await supabaseAdmin.storage
      .from(DELIVERIES_BUCKET)
      .createSignedUrl(submission.storage_path, 3600, { download: `${deliverable?.title ?? "delivery"} - ${submission.file_name}` });
    if (error || !data?.signedUrl) throw new Error(error?.message ?? "No link");
    return NextResponse.json({ url: data.signedUrl });
  } catch (error) {
    return errorResponse(error, "delivery link");
  }
}

/** POST /api/campaigns/:id/submissions/:submissionId — { decision: approve | changes, notes } */
export async function POST(req: Request, { params }: Params) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { id, submissionId } = await params;
  if (!validId(id) || !validId(submissionId)) return notFound();
  const body = await readBody(req);
  if (body.decision !== "approve" && body.decision !== "changes") return badRequest("Approve it or ask for changes.");
  try {
    const campaign = await loadOwnedCampaign(caller.userId, id);
    if (!campaign) return notFound("Campaign not found.");
    const notes = text(body.notes, 2000);
    const result = await reviewSubmission(campaign, submissionId, body.decision as ReviewDecision, notes);
    if (body.decision !== "changes" || productionOf(campaign) !== "agent" || !notes) return NextResponse.json(result);

    // The change request is recorded; the agent starting on it is a second step that can wait for a retry.
    try {
      const run = await reviseRemixRun(campaign, submissionId, notes);
      return NextResponse.json({ ...result, remix: run ? { status: run.status, detail: run.detail } : null });
    } catch (error) {
      if (!(error instanceof CampaignActionError)) console.error("[campaigns/api] send changes to the agent", error);
      const reason = error instanceof CampaignActionError ? error.message : "The agent couldn't start on it.";
      return NextResponse.json({ ...result, remix_error: `${reason} Send it to the agent again from the deliverable.` });
    }
  } catch (error) {
    return errorResponse(error, "review delivery");
  }
}
