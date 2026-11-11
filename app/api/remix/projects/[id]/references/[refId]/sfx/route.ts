import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { createSfx, getSfx } from "@/lib/remix/sfx";

// AI sound separation of up to 6 minutes of audio, then storing both files.
export const maxDuration = 300;

type Params = { params: Promise<{ id: string; refId: string }> };

/** GET — the latest sound separated from this reference (if any), and the price. */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id, refId } = await params;
    return NextResponse.json({ success: true, ...(await getSfx(auth.userId, { kind: "reference", projectId: id, id: refId })) });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}

/** POST { sound } — separate the named sound from this audio reference (rights re-checked). Refunded on failure. */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id, refId } = await params;
    const body = await req.json().catch(() => ({}));
    const result = await createSfx(auth.userId, { kind: "reference", projectId: id, id: refId }, body);
    return NextResponse.json({ success: true, ...result }, { status: 201 });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
