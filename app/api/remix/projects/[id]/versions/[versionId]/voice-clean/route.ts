import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { createVoiceClean, getVoiceClean } from "@/lib/remix/voiceCleanup";

// AI voice isolation of up to 6 minutes of audio, then storing the clean copy.
export const maxDuration = 300;

type Params = { params: Promise<{ id: string; versionId: string }> };

/** GET — the cleaned voice of this version (if made), and the price. */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id, versionId } = await params;
    return NextResponse.json({ success: true, ...(await getVoiceClean(auth.userId, { kind: "version", projectId: id, id: versionId })) });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}

/** POST — clean the voice of this audio result. Refunded on failure. */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id, versionId } = await params;
    const result = await createVoiceClean(auth.userId, { kind: "version", projectId: id, id: versionId });
    return NextResponse.json({ success: true, ...result }, { status: 201 });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
