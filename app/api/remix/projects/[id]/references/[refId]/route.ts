import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { deleteReference, projectErrorResponse, updateReference } from "@/lib/remix/projects";

type Params = { params: Promise<{ id: string; refId: string }> };

/** PATCH — change a reference's role or position. */
export async function PATCH(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id, refId } = await params;
    const body = await req.json().catch(() => ({}));
    const reference = await updateReference(auth.userId, id, refId, body ?? {});
    return NextResponse.json({ success: true, reference });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}

/** DELETE — remove a reference from the project (the file itself is kept). */
export async function DELETE(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id, refId } = await params;
    await deleteReference(auth.userId, id, refId);
    return NextResponse.json({ success: true });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
