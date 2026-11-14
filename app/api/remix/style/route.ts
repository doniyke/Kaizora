import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { editStyle, forgetStyle, getStyle } from "@/lib/remix/creatorStyle";

/** GET /api/remix/style — what the agent has learned about the signed-in creator. */
export async function GET(req: NextRequest) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  try {
    return NextResponse.json({ success: true, style: await getStyle(auth.userId) });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}

/** PATCH /api/remix/style — { removeLine } or { removeCorrection: { at, said } }: remove one thing it learned. */
export async function PATCH(req: NextRequest) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  try {
    const body = await req.json().catch(() => ({}));
    return NextResponse.json({ success: true, style: await editStyle(auth.userId, body ?? {}) });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}

/** DELETE /api/remix/style — forget everything the agent learned about the creator. */
export async function DELETE(req: NextRequest) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  try {
    await forgetStyle(auth.userId);
    return NextResponse.json({ success: true });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
