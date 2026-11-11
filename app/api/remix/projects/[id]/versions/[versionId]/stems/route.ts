import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { createStems, listStems } from "@/lib/remix/stems";

// AI separation of up to 6 minutes of audio, then storing each stem.
export const maxDuration = 300;

type Params = { params: Promise<{ id: string; versionId: string }> };

/** GET — stems already split for this audio result, and the price of a split. */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id, versionId } = await params;
    return NextResponse.json({ success: true, ...(await listStems(auth.userId, { kind: "version", projectId: id, id: versionId })) });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}

/** POST { mode: "four" | "six" } — split the result into stems. Paid; refunded on failure. */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id, versionId } = await params;
    const body = await req.json().catch(() => ({}));
    const result = await createStems(auth.userId, { kind: "version", projectId: id, id: versionId }, body?.mode);
    return NextResponse.json({ success: true, ...result }, { status: 201 });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
