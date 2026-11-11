import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { createNarration, narrationInfo } from "@/lib/remix/narration";
import { analyzeSoon } from "@/lib/remix/autoAnalysis";

// Text to speech of up to 5,000 characters, then storing and adding it.
export const maxDuration = 300;

type Params = { params: Promise<{ id: string }> };

/** GET — the price of a narration. */
export async function GET(req: NextRequest) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  return NextResponse.json({ success: true, ...(await narrationInfo()) });
}

/** POST { script, voice, language? } — read the script with a stock voice and add it as a reference. Refunded on failure. */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const result = await createNarration(auth.userId, id, body);
    analyzeSoon(auth.userId, id, [(result.reference as { id?: string } | null)?.id]);
    return NextResponse.json({ success: true, ...result }, { status: 201 });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
