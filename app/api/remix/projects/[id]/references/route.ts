import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { addReference, projectErrorResponse, reorderReferences } from "@/lib/remix/projects";
import { analyzeSoon } from "@/lib/remix/autoAnalysis";

// New references are analysed right after the response (lib/remix/autoAnalysis.ts).
export const maxDuration = 120;

/**
 * POST /api/remix/projects/[id]/references — add a reference.
 *   { assetId, role? }                                library asset (rights checked)
 *   { storagePath, rightsConfirmed: true, role? }     file uploaded to remix-references/<userId>/
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const reference = await addReference(auth.userId, id, body ?? {});
    analyzeSoon(auth.userId, id, [reference?.id]);
    return NextResponse.json({ success: true, reference }, { status: 201 });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}

/** PATCH { order: [referenceId, …] } — the creator's order; the first of each role leads. */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    await reorderReferences(auth.userId, id, body?.order);
    return NextResponse.json({ success: true });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
