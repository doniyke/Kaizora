import { NextResponse } from "next/server";
import { REDRAFT_NOTE_MAX } from "@/lib/campaigns/brief";
import { loadOwnedCampaign } from "@/lib/campaigns/data";
import { cancelCampaign } from "@/lib/campaigns/hiring";
import { badRequest, errorResponse, notFound, readBody, requireUser, text, validId } from "@/lib/campaigns/http";
import { brandCampaignAction, type BrandCampaignAction } from "@/lib/campaigns/manage";
import { assignMaker, produceInHouse } from "@/lib/campaigns/inHouse";
import { cancellationPreview, escalateCancellation, requestCancellation, respondToCancellation, withdrawCancellation } from "@/lib/campaigns/cancellations";

type CancellationAction = "cancel" | "cancellation_accept" | "cancellation_decline" | "cancellation_dispute" | "cancellation_counter" | "cancellation_withdraw";
type InHouseAction = "produce_in_house" | "assign_maker";
const ACTIONS = new Set<BrandCampaignAction | CancellationAction | InHouseAction>([
  "approve_brief", "redraft_brief", "find_creators", "produce_with_agent", "produce_in_house", "assign_maker",
  "cancel", "cancellation_accept", "cancellation_decline", "cancellation_dispute", "cancellation_counter", "cancellation_withdraw",
]);

/**
 * POST /api/campaigns/:id/actions — { action, note?, cancellation_id?, maker_id? }
 * produce_in_house / assign_maker: a teammate makes it in-house (maker_id; the caller when left out).
 * cancel: at once when there's nothing to split (before a creator, or a full refund the rules give);
 * otherwise a request the creator answers (cancellations.ts).
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { id } = await params;
  if (!validId(id)) return notFound();
  const body = await readBody(req);
  const { action, note } = body;
  if (typeof action !== "string" || !ACTIONS.has(action as BrandCampaignAction)) return badRequest("Unknown action.");
  try {
    const campaign = await loadOwnedCampaign(caller.userId, id);
    if (!campaign) return notFound("Campaign not found.");
    const requestId = String(body.cancellation_id ?? "");
    switch (action) {
      case "produce_in_house":
      case "assign_maker": {
        const makerId = body.maker_id === undefined || body.maker_id === null ? caller.personId : String(body.maker_id);
        if (!validId(makerId)) return badRequest("Choose a teammate.");
        if (action === "produce_in_house") await produceInHouse(campaign, makerId, caller.personId);
        else await assignMaker(campaign, makerId, caller.personId);
        return NextResponse.json({ ok: true });
      }
      case "cancel": {
        const preview = await cancellationPreview(campaign, "brand");
        if (preview?.needsAnswer) {
          await requestCancellation(campaign, "brand", caller.userId, text(note, 1000) ?? "");
          return NextResponse.json({ ok: true, requested: true });
        }
        await cancelCampaign(campaign);
        return NextResponse.json({ ok: true });
      }
      case "cancellation_accept":
      case "cancellation_decline":
      case "cancellation_counter":
        if (!validId(requestId)) return badRequest("Choose the request.");
        await respondToCancellation(campaign, requestId, "brand", action.replace("cancellation_", "") as "accept" | "decline" | "counter", text(note, 1000), Number(body.creator_share_bps));
        return NextResponse.json({ ok: true });
      case "cancellation_dispute":
        // After a decline, the side that asked takes it to KAIZORA (Fiverr's way).
        if (!validId(requestId)) return badRequest("Choose the request.");
        await escalateCancellation(campaign, requestId, "brand", text(note, 1000));
        return NextResponse.json({ ok: true });
      case "cancellation_withdraw":
        if (!validId(requestId)) return badRequest("Choose the request.");
        await withdrawCancellation(campaign, requestId, "brand");
        return NextResponse.json({ ok: true });
      default:
        await brandCampaignAction(campaign, action as BrandCampaignAction, text(note, REDRAFT_NOTE_MAX));
        return NextResponse.json({ ok: true });
    }
  } catch (error) {
    return errorResponse(error, `campaign action ${action}`);
  }
}
