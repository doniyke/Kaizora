import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { createBlueprint } from "@/lib/remix/blueprints";
import { projectErrorResponse } from "@/lib/remix/projects";

/**
 * POST /api/remix/projects/[id]/blueprints — Keep / Change / Add → blueprint.
 * Returns the stored blueprint with its credit estimate, or 422 with the
 * conflicts the creator must resolve first. Nothing is charged here.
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
    const result = await createBlueprint(auth.userId, id, body);
    if (!result.ok) {
      return NextResponse.json(
        { success: false, error: "Resolve these first.", conflicts: result.conflicts },
        { status: 422 },
      );
    }
    return NextResponse.json({ success: true, blueprint: result.blueprint, estimate: result.estimate }, { status: 201 });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
