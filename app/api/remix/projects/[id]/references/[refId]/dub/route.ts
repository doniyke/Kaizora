import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { createDub, listDubs } from "@/lib/remix/dubbing";

// AI dubbing of up to 5 minutes of audio or video, then storing the dub.
export const maxDuration = 300;

type Params = { params: Promise<{ id: string; refId: string }> };

/** GET — dubs already made for this reference, and the price. */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id, refId } = await params;
    return NextResponse.json({ success: true, ...(await listDubs(auth.userId, { kind: "reference", projectId: id, id: refId })) });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}

/** POST { language, voiceConsent: true } — dub this audio or video reference (rights re-checked). Refunded on failure. */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id, refId } = await params;
    const body = await req.json().catch(() => ({}));
    const result = await createDub(auth.userId, { kind: "reference", projectId: id, id: refId }, body);
    return NextResponse.json({ success: true, ...result }, { status: 201 });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
