// Start the library worker now, instead of waiting for the scheduler's next
// minute. Called by the routes that queue new work (an upload finishing, a
// "List on marketplace", turning auto-list on), so the agents pick it up at
// once — and work still gets done if the scheduler is ever down.
//
// Safe to call often: the worker caps how many jobs one server runs at once.

import { after } from "next/server";
import { runLibraryWorker } from "@/lib/agency/worker";

const KICK_BUDGET_MS = 55_000;

export function kickWorker(): void {
  try {
    after(async () => {
      try {
        await runLibraryWorker({ budgetMs: KICK_BUDGET_MS, sweep: false });
      } catch (error) {
        console.error("[agency/kick] worker run failed", error);
      }
    });
  } catch {
    // Outside a request (a script, a test): the scheduler picks the work up.
  }
}
