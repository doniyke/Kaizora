import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { getJob, stopJob } from "@/lib/remix/jobs";
import { projectErrorResponse } from "@/lib/remix/projects";
import { appEnv } from "@/lib/appEnv";
import { stopAllowed } from "@/lib/remix/timeCapRules";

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

/** DELETE /api/remix/jobs/[jobId] — stop a queued or running job; its credits come back. */
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ jobId: string }> },
) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  // No Stop in production (Charles 2026-11-15): a generation runs to the end or to its 30-minute
  // limit, and is refunded only if it fails. Stopping after fal started refunded the credits and
  // still kept the video, which fal had already billed.
  if (!stopAllowed(appEnv)) {
    return NextResponse.json({ success: false, error: "A generation can't be stopped. If it isn't ready within 30 minutes, your credits are refunded." }, { status: 403 });
  }
  try {
    const { jobId } = await params;
    return NextResponse.json({ success: true, ...(await stopJob(auth.userId, jobId)) });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
