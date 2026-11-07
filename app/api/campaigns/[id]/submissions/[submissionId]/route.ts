import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { signedUrl } from "@/lib/agency/storage";
import { DELIVERIES_BUCKET, listDeliverables, loadOwnedCampaign, loadSubmission } from "@/lib/campaigns/data";
import { reviewSubmission, type ReviewDecision } from "@/lib/campaigns/deliveries";
import { badRequest, errorResponse, notFound, readBody, requireUser, text, validId } from "@/lib/campaigns/http";

type Params = { params: Promise<{ id: string; submissionId: string }> };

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
    const released = (campaign.status === "delivered" || campaign.status === "completed") && deliverable?.approved_submission_id === submission.id;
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
    return NextResponse.json(
      await reviewSubmission(campaign, submissionId, body.decision as ReviewDecision, text(body.notes, 2000)),
    );
  } catch (error) {
    return errorResponse(error, "review delivery");
  }
}
