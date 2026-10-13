import { after } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { runLibraryWorker } from "@/lib/agency/worker";

// How long one call keeps claiming new jobs. A job claimed inside the window
// runs to completion even past it; the next call (a minute later) picks up
// where this one stopped claiming.
const CLAIM_BUDGET_MS = 55_000;

function authorised(req: Request): boolean {
  const expected = process.env.KAIZORA_WORKER_SECRET;
  const given = req.headers.get("x-kaizora-worker-secret") ?? "";
  if (!expected) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * POST /api/agency/worker — called every minute by the run-library-worker
 * edge function. Runs the agency library job queue in the background.
 */
export async function POST(req: Request) {
  if (!process.env.KAIZORA_WORKER_SECRET) {
    return Response.json({ error: "KAIZORA_WORKER_SECRET is not set" }, { status: 503 });
  }
  if (!authorised(req)) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  after(async () => {
    try {
      const summary = await runLibraryWorker({ budgetMs: CLAIM_BUDGET_MS });
      if (summary.claimed > 0 || summary.auditsQueued > 0) {
        console.log("[agency/worker] run complete", summary);
      }
    } catch (error) {
      console.error("[agency/worker] run crashed", error);
    }
  });

  return Response.json({ accepted: true }, { status: 202 });
}
