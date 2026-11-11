import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { getJob } from "@/lib/remix/jobs";
import { projectErrorResponse } from "@/lib/remix/projects";

/** GET /api/remix/jobs/[jobId] — job status (polling fallback when Realtime is unavailable). */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ jobId: string }> },
) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { jobId } = await params;
    return NextResponse.json({ success: true, ...(await getJob(auth.userId, jobId)) });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
