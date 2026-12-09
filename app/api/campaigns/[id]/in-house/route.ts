import { NextResponse } from "next/server";
import { loadOwnedCampaign } from "@/lib/campaigns/data";
import { badRequest, errorResponse, notFound, readBody, requireUser, text, validId } from "@/lib/campaigns/http";
import { inHouseUploadTarget, submitInHouse } from "@/lib/campaigns/inHouse";

type Params = { params: Promise<{ id: string }> };

/**
 * POST /api/campaigns/:id/in-house — a piece made by the brand's own team (inHouseRules.ts).
 *   { action: "upload_target", deliverable_id, file_name, size_bytes, mime_type } → where the browser uploads it
 *   { action: "submit_upload", deliverable_id, path, file_name, mime_type, note }  → the check agent starts on it
 * The teammate making it, or anyone who can edit.
 */
export async function POST(req: Request, { params }: Params) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { id } = await params;
  if (!validId(id)) return notFound();
  const body = await readBody(req);
  const deliverableId = String(body.deliverable_id ?? "");
  if (!validId(deliverableId)) return badRequest("Choose a deliverable.");
  const person = { id: caller.personId, role: caller.role };
  try {
    const campaign = await loadOwnedCampaign(caller.userId, id);
    if (!campaign) return notFound("Campaign not found.");
    switch (body.action) {
      case "upload_target":
        return NextResponse.json(
          await inHouseUploadTarget(campaign, person, {
            deliverableId,
            fileName: String(body.file_name ?? ""),
            sizeBytes: Number(body.size_bytes),
            mimeType: text(body.mime_type, 200),
          }),
        );
      case "submit_upload":
        return NextResponse.json({
          submission: await submitInHouse(campaign, person, {
            deliverableId,
            path: String(body.path ?? ""),
            fileName: String(body.file_name ?? ""),
            mimeType: text(body.mime_type, 200),
            note: text(body.note, 1000),
          }),
        });
      default:
        return badRequest("Unknown action.");
    }
  } catch (error) {
    return errorResponse(error, `campaign in-house ${String(body.action)}`);
  }
}
