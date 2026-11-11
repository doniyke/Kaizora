import { NextResponse } from "next/server";
import { loadHiredCampaign } from "@/lib/campaigns/data";
import { badRequest, errorResponse, notFound, readBody, requireUser, text, validId } from "@/lib/campaigns/http";
import { dismissStorefrontDraft, publishStorefrontDraft } from "@/lib/campaigns/storefront";

/** POST /api/creator/jobs/:id/storefront/:draftId — { action: publish | dismiss, title?, description?, price_cents? } */
export async function POST(req: Request, { params }: { params: Promise<{ id: string; draftId: string }> }) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { id, draftId } = await params;
  if (!validId(id) || !validId(draftId)) return notFound();
  const body = await readBody(req);
  try {
    const campaign = await loadHiredCampaign(caller.userId, id);
    if (!campaign) return notFound("Job not found.");
    if (body.action === "dismiss") {
      await dismissStorefrontDraft(caller.userId, draftId);
      return NextResponse.json({ ok: true });
    }
    if (body.action !== "publish") return badRequest("Publish or dismiss.");
    const result = await publishStorefrontDraft(caller.userId, draftId, {
      title: text(body.title, 120) ?? undefined,
      description: text(body.description, 4000) ?? undefined,
      price_cents: body.price_cents === undefined ? undefined : Number(body.price_cents),
    });
    return NextResponse.json(result);
  } catch (error) {
    return errorResponse(error, "storefront draft");
  }
}
