import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { createSfx, getSfx } from "@/lib/remix/sfx";

// AI sound separation of up to 6 minutes of audio, then storing both files.
export const maxDuration = 300;

type Params = { params: Promise<{ id: string; versionId: string }> };

/** GET — the latest sound separated from this version (if any), and the price. */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id, versionId } = await params;
    return NextResponse.json({ success: true, ...(await getSfx(auth.userId, { kind: "version", projectId: id, id: versionId })) });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}

/** POST { sound } — separate the named sound from this audio result. Refunded on failure. */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id, versionId } = await params;
    const body = await req.json().catch(() => ({}));
    const result = await createSfx(auth.userId, { kind: "version", projectId: id, id: versionId }, body);
    return NextResponse.json({ success: true, ...result }, { status: 201 });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
