import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { elementPictureCost, generateElementPicture } from "@/lib/remix/elementGen";
import { analyzeSoon } from "@/lib/remix/autoAnalysis";

// One image call, then storing and adding it.
export const maxDuration = 120;

type Params = { params: Promise<{ id: string }> };

/** GET — the price of one generated picture. */
export async function GET(req: NextRequest) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  return NextResponse.json({ success: true, ...(await elementPictureCost()) });
}

/**
 * POST { kind, description, view, fromReferenceId? } — make one picture of a
 * character, product, outfit, place or style (view 0 from the description,
 * later views from the first picture) and add it to the project. Refunded on failure.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  try {
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const result = await generateElementPicture(auth.userId, id, body);
    analyzeSoon(auth.userId, id, [(result.reference as { id?: string } | null)?.id]);
    return NextResponse.json({ success: true, ...result }, { status: 201 });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
