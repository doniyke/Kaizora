// Lip sync in the Decision Layer (Charles 2026-11-19: "I sent the same video with the bad lip sync …
// it didn't get repaired. I think the decision layer didn't catch it"). The evaluation watches a video
// WITH its sound (the Remix Studio's own lip sync check), shows the rating, and a clip whose lips are
// off is handed to the studio as a lip sync repair, not a remake. Pure.

export type LipSyncFinding = { score: number; weak: boolean; reason: string };

/** The finding an evaluation carries (`evaluation.lipSync`), or null: nobody speaks, no sound, not checked. */
export function lipSyncFinding(evaluation: unknown): LipSyncFinding | null {
  const raw = evaluation && typeof evaluation === "object" ? (evaluation as { lipSync?: unknown }).lipSync : null;
  if (!raw || typeof raw !== "object") return null;
  const { score, weak, reason } = raw as { score?: unknown; weak?: unknown; reason?: unknown };
  if (typeof score !== "number" || !Number.isFinite(score)) return null;
  return {
    score: Math.max(0, Math.min(100, Math.round(score))),
    weak: weak === true,
    reason: typeof reason === "string" ? reason.trim().slice(0, 300) : "",
  };
}

/** The first edit of a clip whose lips are off: it is fixed before anything else. */
export function lipSyncEdit(f: LipSyncFinding): { edit: string; why: string; effort: "Quick" } {
  return {
    edit: "Fix the lip sync: redraw the mouths to follow the video's own sound (Remix Studio → lip sync).",
    why: `The voice and the lips are out of sync (lip sync ${f.score}/100)${f.reason ? `: ${f.reason}` : ""}. Viewers notice it in the first seconds and stop trusting the ad.`,
    effort: "Quick",
  };
}

/**
 * The evaluation with a weak lip sync made the first thing to fix: the first edit, a weakness, the first
 * next step, and never "ready to list" while the lips are off. Anything else is left as it was.
 */
export function withLipSync<E extends Record<string, unknown>>(evaluation: E, finding: LipSyncFinding | null): E & { lipSync?: LipSyncFinding } {
  if (!finding) return evaluation;
  if (!finding.weak) return { ...evaluation, lipSync: finding };
  const edit = lipSyncEdit(finding);
  const list = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
  const critique = (evaluation.contentCritique && typeof evaluation.contentCritique === "object" ? evaluation.contentCritique : {}) as Record<string, unknown>;
  const ready = evaluation.decision === "yes";
  return {
    ...evaluation,
    lipSync: finding,
    exactEdits: [edit, ...list(evaluation.exactEdits)],
    contentCritique: { ...critique, weaknesses: [`Lip sync: ${edit.why}`, ...list<string>(critique.weaknesses)] },
    nextSteps: ["Fix the lip sync in the Remix Studio", ...list<string>(evaluation.nextSteps)],
    ...(ready
      ? {
          decision: "not-yet",
          title: "Almost There — Fix the Lip Sync First",
          worthIt: { verdict: "maybe", explanation: `Ready once the lip sync is fixed. ${edit.why}` },
        }
      : {}),
  };
}
