import { after, NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { createJob } from "@/lib/remix/jobs";
import { projectErrorResponse } from "@/lib/remix/projects";
import { runRemixWorker } from "@/lib/remix/worker";

/**
 * POST /api/remix/projects/[id]/jobs — start generation for an approved blueprint.
 * Body: { blueprintId, idempotencyKey, parentVersionId? }
 * Reserves the blueprint's credits (refunded on failure). Re-sending the same
 * idempotencyKey returns the same job without charging again.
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
    const { job, created } = await createJob(auth.userId, id, body ?? {});

    // Start right away instead of waiting for the next cron tick.
    if (created) {
      after(async () => {
        try {
          await runRemixWorker({ budgetMs: 55_000 });
        } catch (error) {
          console.error("[remix/jobs] immediate worker run failed", error);
        }
      });
    }

    return NextResponse.json({ success: true, job, created }, { status: created ? 202 : 200 });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
