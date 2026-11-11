import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { createStills, listStills } from "@/lib/remix/variants";

// Frame extraction runs FFmpeg on up to 15 seconds of 1080p.
export const maxDuration = 120;

type Params = { params: Promise<{ id: string; versionId: string }> };

/** GET — the poster and keyframes already extracted for this video version. */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id, versionId } = await params;
    return NextResponse.json({ success: true, stills: await listStills(auth.userId, id, versionId) });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}

/** POST — extract a poster and the three checked frames. Free; no AI generation. */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id, versionId } = await params;
    const stills = await createStills(auth.userId, id, versionId);
    return NextResponse.json({ success: true, stills }, { status: 201 });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
