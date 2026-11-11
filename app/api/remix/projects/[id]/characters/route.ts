import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { createCharacter, newCharacterInfo } from "@/lib/remix/newCharacter";
import { analyzeSoon } from "@/lib/remix/autoAnalysis";

// One text-to-image call, then storing and adding it.
export const maxDuration = 120;

type Params = { params: Promise<{ id: string }> };

/** GET — the price of a new character. */
export async function GET(req: NextRequest) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  return NextResponse.json({ success: true, ...(await newCharacterInfo()) });
}

/** POST { description } — make an original character and add it as a character reference. Refunded on failure. */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const result = await createCharacter(auth.userId, id, body);
    analyzeSoon(auth.userId, id, [(result.reference as { id?: string } | null)?.id]);
    return NextResponse.json({ success: true, ...result }, { status: 201 });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
