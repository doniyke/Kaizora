import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { loadProject, projectErrorResponse } from "@/lib/remix/projects";

/** GET /api/remix/projects/[id] — the project and its references (with previews). */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id } = await params;
    return NextResponse.json({ success: true, ...(await loadProject(auth.userId, id)) });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
