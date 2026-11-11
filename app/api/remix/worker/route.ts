import { after } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { runRemixWorker } from "@/lib/remix/worker";

// How long one call keeps claiming new jobs. A job claimed inside the window
// runs to completion; the next call (a minute later) picks up the rest.
const CLAIM_BUDGET_MS = 55_000;

function authorized(req: Request): boolean {
  const expected = process.env.KAIZORA_WORKER_SECRET;
  const given = req.headers.get("x-kaizora-worker-secret") ?? "";
  if (!expected) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** POST /api/remix/worker — called every minute by the run-remix-worker edge function. */
export async function POST(req: Request) {
  if (!process.env.KAIZORA_WORKER_SECRET) {
    return Response.json({ error: "KAIZORA_WORKER_SECRET is not set" }, { status: 503 });
  }
  if (!authorized(req)) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  after(async () => {
    try {
      const summary = await runRemixWorker({ budgetMs: CLAIM_BUDGET_MS });
      if (summary.claimed > 0) console.log("[remix/worker] run complete", summary);
    } catch (error) {
      console.error("[remix/worker] run crashed", error);
    }
  });

  return Response.json({ accepted: true }, { status: 202 });
}
