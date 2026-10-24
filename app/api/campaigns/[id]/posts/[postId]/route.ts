import { NextResponse } from "next/server";
import { loadOwnedCampaign } from "@/lib/campaigns/data";
import { errorResponse, notFound, readBody, requireUser, validId } from "@/lib/campaigns/http";
import { updatePost } from "@/lib/campaigns/posts";

/**
 * PATCH /api/campaigns/:id/posts/:postId
 *   { caption?, title?, scheduled_for? }  edit before it goes out
 *   { cancel: true }                      don't post it
 *   { posted_url }                        posted by hand; here's the link
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string; postId: string }> }) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { id, postId } = await params;
  if (!validId(id) || !validId(postId)) return notFound();
  const body = await readBody(req);
  try {
    const campaign = await loadOwnedCampaign(caller.userId, id);
    if (!campaign) return notFound("Campaign not found.");
    const post = await updatePost(campaign, postId, {
      caption: typeof body.caption === "string" ? body.caption : undefined,
      title: body.title === null || typeof body.title === "string" ? (body.title as string | null) : undefined,
      scheduled_for: typeof body.scheduled_for === "string" ? body.scheduled_for : undefined,
      cancel: body.cancel === true,
      posted_url: typeof body.posted_url === "string" ? body.posted_url : undefined,
    });
    return NextResponse.json({ post });
  } catch (error) {
    return errorResponse(error, "update post");
  }
}
