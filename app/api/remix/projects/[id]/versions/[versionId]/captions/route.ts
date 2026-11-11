import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { createCaptions, listCaptions } from "@/lib/remix/captions";

// Transcription plus burning the captions into a copy of the video.
export const maxDuration = 300;

type Params = { params: Promise<{ id: string; versionId: string }> };

/** GET — caption files already made for this video result, and the price. */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  try {
    const { id, versionId } = await params;
    return NextResponse.json({ success: true, ...(await listCaptions(auth.userId, id, versionId)) });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}

/** POST { burn?: boolean, language?: "auto" | "en" | … } — transcribe the speech into captions. */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  try {
    const { id, versionId } = await params;
    const body = await req.json().catch(() => ({}));
    return NextResponse.json({ success: true, ...(await createCaptions(auth.userId, id, versionId, body)) }, { status: 201 });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
