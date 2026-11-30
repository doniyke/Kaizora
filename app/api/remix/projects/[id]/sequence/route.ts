import { after, NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { createNotification } from "@/lib/notifications";
import { checkSequence, renderSequence } from "@/lib/enterprise/sequence";
import { cleanSequence } from "@/lib/enterprise/sequenceRules";

type Params = { params: Promise<{ id: string }> };

/**
 * POST /api/remix/projects/:id/sequence — { version_ids (in order), transition: cut | fade }: join the
 * project's video shots into one edit. Renders in the background; the edit appears as a new version
 * ("Joined video (N clips)") and a notification says when it's ready.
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
    after(async () => {
      try {
        const versionId = await renderSequence(ownerId, id, shots, request.transition);
        await createNotification({ user_id: ownerId, type: "enterprise_update", title: "Your joined video is ready", body: `${shots.length} clips joined into one video.`, link: `/remix/studio/${id}?version=${versionId}` });
      } catch (error) {
        await createNotification({ user_id: ownerId, type: "enterprise_update", title: "The edit couldn't be made", body: (error as Error).message.slice(0, 300), link: `/remix/studio/${id}` });
      }
    });
    return NextResponse.json({ success: true, rendering: true }, { status: 202 });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
