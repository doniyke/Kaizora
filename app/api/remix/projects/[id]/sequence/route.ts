import { randomUUID } from "node:crypto";
import { after, NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { assertUuid, projectErrorResponse } from "@/lib/remix/projects";
import { createNotification } from "@/lib/notifications";
import { checkSequence, joinStatus, renderSequence } from "@/lib/enterprise/sequence";
import { joinLabel, joinPercent } from "@/lib/enterprise/joinProgress";
import { cleanSequence } from "@/lib/enterprise/sequenceRules";

type Params = { params: Promise<{ id: string }> };

/**
 * POST /api/remix/projects/:id/sequence — { version_ids (in order), transition: cut | fade }: join the
 * project's video shots into one edit. Renders in the background; the edit appears as a new version
 * ("Joined video (N clips)", with the returned join_id as its id) and a notification says when it's ready.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  const { id } = await params;
  const request = cleanSequence(await req.json().catch(() => ({})));
  if (!request.ok) return NextResponse.json({ success: false, error: request.error }, { status: 400 });
  try {
    const shots = await checkSequence(auth.userId, id, request.versionIds);
    const ownerId = auth.userId;
    const joinId = randomUUID();
    after(async () => {
      try {
        const versionId = await renderSequence(ownerId, id, shots, request.transition, joinId);
        await createNotification({ user_id: ownerId, type: "enterprise_update", title: "Your joined video is ready", body: `${shots.length} clips joined into one video.`, link: `/remix/studio/${id}?version=${versionId}` });
      } catch (error) {
        console.error("[join clips]", error);
        await createNotification({ user_id: ownerId, type: "enterprise_update", title: "Your clips couldn't be joined", body: plainReason(error), link: `/remix/sequence?project=${id}`, metadata: { join_id: joinId } });
      }
    });
    return NextResponse.json({ success: true, rendering: true, join_id: joinId }, { status: 202 });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}

/** GET /api/remix/projects/:id/sequence?join=<join_id> — how that join is doing, for the page that waits for it. */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  try {
    const { id } = await params;
    const result = await joinStatus(auth.userId, assertUuid(id, "project id"), assertUuid(req.nextUrl.searchParams.get("join") ?? "", "join id"));
    if (result.status !== "working") return NextResponse.json({ success: true, ...result });
    return NextResponse.json({ success: true, status: "working", label: joinLabel(result.step), percent: result.step ? joinPercent(result.step) : null });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}

/** The tool's own output means nothing to a creator; our own messages do. */
function plainReason(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  return !message || message.startsWith("ffmpeg") ? "Something went wrong while joining them. Your clips are safe: please try again." : message.slice(0, 300);
}
