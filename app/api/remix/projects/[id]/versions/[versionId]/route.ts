import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { deleteVersion, getVersion, updateVersionLabel } from "@/lib/remix/versions";

type Params = { params: Promise<{ id: string; versionId: string }> };

/** GET — one version: preview, checks, references to compare with, and the "Make changes" pre-fill. */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id, versionId } = await params;
    return NextResponse.json({ success: true, ...(await getVersion(auth.userId, id, versionId)) });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}

/** PATCH { label } — rename a version (null clears it). */
export async function PATCH(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id, versionId } = await params;
    const body = await req.json().catch(() => ({}));
    const version = await updateVersionLabel(auth.userId, id, versionId, body?.label);
    return NextResponse.json({ success: true, version });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}

/** DELETE — remove one version (the bin on the versions strip). */
export async function DELETE(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id, versionId } = await params;
    await deleteVersion(auth.userId, id, versionId);
    return NextResponse.json({ success: true });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
