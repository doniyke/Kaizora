import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { createDub, listDubs } from "@/lib/remix/dubbing";

// AI dubbing of up to 5 minutes of audio or video, then storing the dub.
export const maxDuration = 300;

type Params = { params: Promise<{ id: string; versionId: string }> };

/** GET — dubs already made for this version, and the price. */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id, versionId } = await params;
    return NextResponse.json({ success: true, ...(await listDubs(auth.userId, { kind: "version", projectId: id, id: versionId })) });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}

/** POST { language, voiceConsent: true } — dub this audio or video result. Refunded on failure. */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id, versionId } = await params;
    const body = await req.json().catch(() => ({}));
    const result = await createDub(auth.userId, { kind: "version", projectId: id, id: versionId }, body);
    return NextResponse.json({ success: true, ...result }, { status: 201 });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
