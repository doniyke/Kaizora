import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { DELIVERIES_BUCKET, loadHiredCampaign, loadSubmission } from "@/lib/campaigns/data";
import { errorResponse, notFound, requireUser, validId } from "@/lib/campaigns/http";

/** GET /api/creator/jobs/:id/files/:submissionId?file=original|preview — the creator's own upload. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string; submissionId: string }> }) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { id, submissionId } = await params;
  if (!validId(id) || !validId(submissionId)) return notFound();
  try {
    const campaign = await loadHiredCampaign(caller.userId, id);
    const submission = await loadSubmission(submissionId);
    if (!campaign || !submission || submission.campaign_id !== campaign.id || submission.creator_id !== caller.userId) {
      return notFound("File not found.");
    }
    const original = new URL(req.url).searchParams.get("file") === "original";
    const path = original ? submission.storage_path : submission.preview_path;
    if (!path) return notFound("No preview yet.");
    const { data, error } = await supabaseAdmin.storage
      .from(DELIVERIES_BUCKET)
      .createSignedUrl(path, 3600, original ? { download: submission.file_name } : undefined);
    if (error || !data?.signedUrl) throw new Error(error?.message ?? "No link");
    return NextResponse.json({ url: data.signedUrl });
  } catch (error) {
    return errorResponse(error, "creator file link");
  }
}
