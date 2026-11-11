import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { createVariant, listVariants } from "@/lib/remix/variants";

// Video crops run FFmpeg on up to 15 seconds of 1080p.
export const maxDuration = 120;

type Params = { params: Promise<{ id: string; versionId: string }> };

/** GET — the aspect-ratio crops already made for this version. */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id, versionId } = await params;
    return NextResponse.json({ success: true, variants: await listVariants(auth.userId, id, versionId) });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}

/** POST { ratio } — centre-crop the result to 16:9, 9:16, 1:1 or 4:5. Free; no AI generation. */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id, versionId } = await params;
    const body = await req.json().catch(() => ({}));
    const variant = await createVariant(auth.userId, id, versionId, body?.ratio);
    return NextResponse.json({ success: true, variant }, { status: 201 });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
