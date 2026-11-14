import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { listPrompts } from "@/lib/remix/promptHistory";

/** GET /api/remix/prompts?q= — the creator's prompt history, most recently used first. */
export async function GET(req: NextRequest) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  try {
    return NextResponse.json({ success: true, ...(await listPrompts(auth.userId, req.nextUrl.searchParams.get("q"))) });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
