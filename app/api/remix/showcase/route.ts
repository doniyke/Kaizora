import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { listAdShowcase } from "@/lib/remix/adShowcase";

/** GET /api/remix/showcase — the creator's own latest versions per ad type, for the start-screen cards. */
export async function GET(req: NextRequest) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  try {
    return NextResponse.json({ success: true, showcase: await listAdShowcase(auth.userId) });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
