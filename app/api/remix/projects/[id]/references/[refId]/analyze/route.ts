import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { analyzeReference } from "@/lib/remix/dna";
import { projectErrorResponse } from "@/lib/remix/projects";

/**
 * POST /api/remix/projects/[id]/references/[refId]/analyze — runs Reference
 * DNA analysis on an image reference and returns the updated reference.
 * Re-running replaces earlier DNA (including creator edits).
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; refId: string }> },
) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id, refId } = await params;
    const reference = await analyzeReference(auth.userId, id, refId);
    return NextResponse.json({ success: true, reference });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
