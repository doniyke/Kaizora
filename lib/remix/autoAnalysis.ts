import { after } from "next/server";
import { analyzeReference } from "@/lib/remix/dna";
import { ProjectError } from "@/lib/remix/projects";

/** A service hiccup gets one more try; a bad file (4xx) is final. */
export async function analyzeWithRetry(userId: string, projectId: string, referenceId: string) {
  try {
    return await analyzeReference(userId, projectId, referenceId);
  } catch (error) {
    if (error instanceof ProjectError && error.status < 500) throw error;
    await new Promise((r) => setTimeout(r, 3000));
    return analyzeReference(userId, projectId, referenceId);
  }
}

/**
 * Analyses newly added references automatically, right after the response is
 * sent (so adding stays instant). Every way a reference enters a project calls
 * this: uploads, Library and agency files, Decision Layer hand-offs, narration,
 * saved characters without stored analysis, and agents. A failure is recorded
 * on the reference (dna_status "failed") by analyzeReference itself, and the
 * studio offers "Try again". Analysis is free for the creator.
 */
export function analyzeSoon(userId: string, projectId: string, referenceIds: Array<string | null | undefined>): void {
  const ids = Array.from(new Set(referenceIds.filter((id): id is string => typeof id === "string" && id.length > 0)));
  if (ids.length === 0) return;
  after(async () => {
    const results = await Promise.allSettled(ids.map((id) => analyzeWithRetry(userId, projectId, id)));
    const failed = results.filter((r) => r.status === "rejected").length;
    if (failed) console.warn("[remix/auto-analysis] some references could not be analysed", { projectId, failed, of: ids.length });
  });
}
