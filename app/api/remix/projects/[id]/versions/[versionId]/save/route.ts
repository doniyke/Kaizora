import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { saveVersionToLibrary } from "@/lib/remix/saveVersion";

/**
 * POST /api/remix/projects/[id]/versions/[versionId]/save — save a version
 * to the library (private). Returns the asset id and whether it may be
 * listed on the marketplace (with reasons when it may not). Idempotent.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; versionId: string }> },
) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id, versionId } = await params;
    const result = await saveVersionToLibrary(auth.userId, id, versionId);
    return NextResponse.json({ success: true, ...result }, { status: result.alreadySaved ? 200 : 201 });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
