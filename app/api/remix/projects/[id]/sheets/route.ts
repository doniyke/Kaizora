import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { generateSheet } from "@/lib/remix/sheetGen";

// One image call, then storing it.
export const maxDuration = 120;

type Params = { params: Promise<{ id: string }> };

/**
 * POST { kind: "character" | "clothing", name, wears? } — make the element's
 * sheet (every view in one picture), a character optionally in an outfit from
 * this ad. Replaces its previous sheet in the ad. Refunded on failure.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  try {
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const result = await generateSheet(auth.userId, id, body);
    return NextResponse.json({ success: true, ...result }, { status: 201 });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
