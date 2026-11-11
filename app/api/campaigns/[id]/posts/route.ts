import { NextResponse } from "next/server";
import { loadOwnedCampaign } from "@/lib/campaigns/data";
import { errorResponse, notFound, readBody, requireUser, validId } from "@/lib/campaigns/http";
import { scheduleAutopilotPosts, schedulePost } from "@/lib/campaigns/posts";

/**
 * POST /api/campaigns/:id/posts
 *   { deliverable_id, platform?, connection_id?, caption?, title?, scheduled_for }  one post
 *   { plan: true }  the posting agent schedules every approved piece on the posting plan
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { id } = await params;
  if (!validId(id)) return notFound();
  const body = await readBody(req);
  try {
    const campaign = await loadOwnedCampaign(caller.userId, id);
    if (!campaign) return notFound("Campaign not found.");
    if (body.plan === true) {
      if (campaign.status !== "delivered" && campaign.status !== "completed") {
        return NextResponse.json({ error: "Posts can be planned once the files are delivered." }, { status: 400 });
      }
      return NextResponse.json({ scheduled: await scheduleAutopilotPosts(campaign) });
    }
    const post = await schedulePost(campaign, {
      deliverable_id: String(body.deliverable_id ?? ""),
      platform: typeof body.platform === "string" ? body.platform : undefined,
      connection_id: typeof body.connection_id === "string" && body.connection_id ? body.connection_id : null,
      caption: typeof body.caption === "string" ? body.caption : undefined,
      title: typeof body.title === "string" ? body.title : null,
      scheduled_for: String(body.scheduled_for ?? ""),
    });
    return NextResponse.json({ post }, { status: 201 });
  } catch (error) {
    return errorResponse(error, "schedule post");
  }
}
