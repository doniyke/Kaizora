import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { enhancePrompt } from "@/lib/remix/promptEnhance";

// One model call with the ad's pictures attached.
export const maxDuration = 90;

type Params = { params: Promise<{ id: string }> };

/** POST { text, output? } — the creator's idea rewritten into a production-ready prompt. */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  try {
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    return NextResponse.json({ success: true, ...(await enhancePrompt(auth.userId, id, body)) });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
