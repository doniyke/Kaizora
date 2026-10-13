// Phase 2 scoring through an enterprise's own model.
//
// On the default route, library assets are scored by the existing Decision
// Layer analyzers. An enterprise that connected its own model has scoring run
// through that model instead, so this prompt asks for the same six readiness
// axes and the same verdicts the Decision Layer uses — the library, the
// auto-list threshold and buildProfileFromDecision read both the same way.
//
// Pure — the node:test suite loads this file directly.

import type { LibraryModality } from "./media.ts";

export const READINESS_AXES = [
  "Technical Quality",
  "Audience Fit",
  "Differentiation",
  "Packaging Readiness",
  "Creative Clarity",
  "Consistency Control",
] as const;

export const ALIGNMENT_VERDICTS = [
  "monetize-now",
  "monetize-with-fixes",
  "portfolio-only",
  "hold-as-exploration",
  "not-market-ready",
] as const;

export type AlignmentVerdict = (typeof ALIGNMENT_VERDICTS)[number];

export interface LibraryScore {
  score: number;
  verdict: AlignmentVerdict;
  axes: Array<{ axis: string; score: number; note: string }>;
  topPainPoint: string;
  recommendation: string;
}

export function buildScoringPrompt(context: {
  fileName: string;
  modality: LibraryModality;
  title: string;
  description: string;
  facts?: Record<string, unknown>;
}): string {
  return `You are KAIZORA's Decision Layer. Score this ${context.modality} asset for commercial readiness: could a brand or agency license or sell it as-is?

ASSET: ${context.title} (${context.fileName})
WHAT IT IS: ${context.description || "see attached media"}
TECHNICAL FACTS: ${context.facts ? JSON.stringify(context.facts) : "none"}

Score each axis 0-100, honestly — most assets are not market-ready:
${READINESS_AXES.map((axis) => `- ${axis}`).join("\n")}

Return ONLY valid JSON:
{
  "axes": [{"axis": "<one of the axis names above>", "score": 0-100, "note": "one sentence"}],
  "verdict": "${ALIGNMENT_VERDICTS.join(" | ")}",
  "top_pain_point": "the single biggest thing holding this asset back",
  "recommendation": "one sentence: what to do with this asset next"
}`;
}

function clampScore(value: unknown): number | null {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  return Math.min(Math.max(Math.round(parsed), 0), 100);
}

/**
 * The overall score is the mean of the axes the model actually scored — the
 * same "average of six axes" the Decision Layer reports. A reply without any
 * usable axis is rejected so the job retries rather than store a fake zero.
 */
export function normalizeScore(raw: unknown): LibraryScore | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;

  const axes = Array.isArray(record.axes)
    ? record.axes
        .map((entry) => {
          if (!entry || typeof entry !== "object") return null;
          const item = entry as Record<string, unknown>;
          const name = READINESS_AXES.find(
            (axis) => axis.toLowerCase() === String(item.axis ?? "").trim().toLowerCase(),
          );
          const score = clampScore(item.score);
          if (!name || score == null) return null;
          return {
            axis: name,
            score,
            note: typeof item.note === "string" ? item.note.trim().slice(0, 300) : "",
          };
        })
        .filter((axis): axis is { axis: (typeof READINESS_AXES)[number]; score: number; note: string } => axis !== null)
    : [];

  const unique = axes.filter((axis, index) => axes.findIndex((other) => other.axis === axis.axis) === index);
  if (unique.length === 0) return null;

  const score = Math.round(unique.reduce((sum, axis) => sum + axis.score, 0) / unique.length);
  const verdictRaw = String(record.verdict ?? "").trim().toLowerCase();
  const verdict = (ALIGNMENT_VERDICTS as readonly string[]).includes(verdictRaw)
    ? (verdictRaw as AlignmentVerdict)
    : score >= 80
      ? "monetize-now"
      : score >= 60
        ? "monetize-with-fixes"
        : "not-market-ready";

  return {
    score,
    verdict,
    axes: unique,
    topPainPoint: typeof record.top_pain_point === "string" ? record.top_pain_point.trim().slice(0, 400) : "",
    recommendation: typeof record.recommendation === "string" ? record.recommendation.trim().slice(0, 400) : "",
  };
}
