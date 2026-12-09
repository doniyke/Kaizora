import { NextResponse } from "next/server";
import { loadHiredCampaign } from "@/lib/campaigns/data";
import { createUploadTarget, submitAsset, submitUpload } from "@/lib/campaigns/deliveries";
import { withdrawFromJob } from "@/lib/campaigns/hiring";
import { startRemixRun, submitRemixRun } from "@/lib/campaigns/remix";
import { REVIEW_REPLY_MAX } from "@/lib/campaigns/reputation";
import { replyToReview } from "@/lib/campaigns/reviews";
import { postCreatorMessage } from "@/lib/campaigns/thread";
import { badRequest, errorResponse, notFound, readBody, requireUser, text, validId } from "@/lib/campaigns/http";
import { creatorJobView } from "@/lib/campaigns/views";
import { cancellationPreview, escalateCancellation, requestCancellation, respondToCancellation, withdrawCancellation } from "@/lib/campaigns/cancellations";

type Params = { params: Promise<{ id: string }> };

// The Remix Studio agent reads the files and plans before it answers.
export const maxDuration = 300;

/** GET /api/creator/jobs/:id — the job: brief, deliverables, versions, feedback, payment. */
export async function GET(req: Request, { params }: Params) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { id } = await params;
  if (!validId(id)) return notFound();
  try {
    const campaign = await loadHiredCampaign(caller.userId, id);
    if (!campaign) return notFound("Job not found.");
    return NextResponse.json(await creatorJobView(campaign, caller.userId));
  } catch (error) {
    return errorResponse(error, "load job");
  }
}

/**
 * POST /api/creator/jobs/:id
 *   { action: "upload_target", deliverable_id, file_name, size_bytes, mime_type }  → where to upload
 *   { action: "submit_upload", deliverable_id, path, file_name, mime_type, note? }  → after uploading
 *   { action: "submit_asset", deliverable_id, asset_id, note? }                       → something made on KAIZORA
 *   { action: "remix_start", deliverable_id, asset_ids, instruction?, spend_limit, auto_submit }
 *                                                                                     → your Remix Studio agent makes it
 *   { action: "remix_send", run_id }                                                  → send what the agent made
 *   { action: "withdraw", reason? }                                                   → step back before delivering
 *   { action: "reply_review", reply }                                                 → one public reply to the brand's review
 *   { action: "message", body }                                                       → write to the brand's team in the thread
 */
export async function POST(req: Request, { params }: Params) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { id } = await params;
  if (!validId(id)) return notFound();
  const body = await readBody(req);
  try {
    const campaign = await loadHiredCampaign(caller.userId, id);
    if (!campaign) return notFound("Job not found.");
    const deliverableId = String(body.deliverable_id ?? "");

    switch (body.action) {
      case "upload_target":
        if (!validId(deliverableId)) return badRequest("Choose a deliverable.");
        return NextResponse.json(
          await createUploadTarget(campaign, {
            deliverableId,
            fileName: String(body.file_name ?? ""),
            sizeBytes: Number(body.size_bytes ?? 0),
            mimeType: typeof body.mime_type === "string" ? body.mime_type : null,
          }),
        );
      case "submit_upload":
        if (!validId(deliverableId)) return badRequest("Choose a deliverable.");
        return NextResponse.json({
          submission: await submitUpload(campaign, {
            deliverableId,
            path: String(body.path ?? ""),
            fileName: String(body.file_name ?? ""),
            mimeType: typeof body.mime_type === "string" ? body.mime_type : null,
            note: text(body.note, 1000),
          }),
        });
      case "submit_asset":
        if (!validId(deliverableId) || !validId(String(body.asset_id ?? ""))) return badRequest("Choose a deliverable and an asset.");
        return NextResponse.json({
          submission: await submitAsset(campaign, caller.userId, {
            deliverableId,
            assetId: String(body.asset_id),
            note: text(body.note, 1000),
          }),
        });
      case "remix_start":
        if (!validId(deliverableId)) return badRequest("Choose a deliverable.");
        return NextResponse.json({
          run: await startRemixRun(campaign, caller.userId, {
            deliverableId,
            assetIds: body.asset_ids,
            subjectIds: body.subject_ids,
            instruction: text(body.instruction, 2000),
            spendLimit: body.spend_limit,
            autoSubmit: body.auto_submit !== false,
          }),
        });
      case "remix_send":
        if (!validId(String(body.run_id ?? ""))) return badRequest("Choose a result.");
        return NextResponse.json({ run: await submitRemixRun(campaign, caller.userId, String(body.run_id)) });
      case "withdraw": {
        // With work delivered there's money to split: a request the brand answers (cancellations.ts).
        const preview = await cancellationPreview(campaign, "creator");
        if (preview?.needsAnswer) {
          await requestCancellation(campaign, "creator", caller.userId, text(body.reason, 1000) ?? "");
          return NextResponse.json({ ok: true, requested: true });
        }
        await withdrawFromJob(caller.userId, campaign, text(body.reason, 300));
        return NextResponse.json({ ok: true });
      }
      case "cancellation_accept":
      case "cancellation_decline":
      case "cancellation_counter":
        if (!validId(String(body.cancellation_id ?? ""))) return badRequest("Choose the request.");
        await respondToCancellation(campaign, String(body.cancellation_id), "creator", String(body.action).replace("cancellation_", "") as "accept" | "decline" | "counter", text(body.note, 1000), Number(body.creator_share_bps));
        return NextResponse.json({ ok: true });
      case "cancellation_dispute":
        // After a decline, the side that asked takes it to KAIZORA (Fiverr's way).
        if (!validId(String(body.cancellation_id ?? ""))) return badRequest("Choose the request.");
        await escalateCancellation(campaign, String(body.cancellation_id), "creator", text(body.note, 1000));
        return NextResponse.json({ ok: true });
      case "cancellation_withdraw":
        if (!validId(String(body.cancellation_id ?? ""))) return badRequest("Choose the request.");
        await withdrawCancellation(campaign, String(body.cancellation_id), "creator");
        return NextResponse.json({ ok: true });
      case "reply_review":
        await replyToReview(campaign, caller.userId, text(body.reply, REVIEW_REPLY_MAX));
        return NextResponse.json({ ok: true });
      case "message":
        await postCreatorMessage(campaign, caller.userId, { body: body.body });
        return NextResponse.json({ ok: true });
      default:
        return badRequest("Unknown action.");
    }
  } catch (error) {
    return errorResponse(error, `job action ${String(body.action)}`);
  }
}
