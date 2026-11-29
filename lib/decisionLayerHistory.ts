import { supabaseAdmin } from "@/lib/supabaseServer";
import type { Evaluation, ReadinessAxis } from "@/lib/decisionLayerEvaluation";

export type DecisionLayerMediaType = "image" | "video" | "audio" | "text";

export type DecisionVerdict = "yes" | "not-yet" | "no";

const DECISION_VERDICTS: DecisionVerdict[] = ["yes", "not-yet", "no"];

/**
 * An axis as it was stored. `label` and `note` are optional because not every
 * media pipeline fills them in, and a history row must survive a payload that
 * carries only the axis name and its score.
 */
export type StoredReadinessAxis = Partial<ReadinessAxis> &
  Pick<ReadinessAxis, "axis" | "score">;

/**
 * The slice of an evaluation payload the overview columns come from.
 *
 * Stated separately from `Evaluation` on purpose: the evaluate routes assemble
 * their payload out of model output, so TypeScript sees fields like `decision`
 * as a plain `string`. This is the honest shape of what arrives, and the
 * derivations below are what narrow it into columns.
 */
export interface EvaluationSummarySource {
  decision?: string | null;
  title?: string | null;
  overallReadiness?: number | null;
  topPainPoint?: string | null;
  readinessScores?: StoredReadinessAxis[] | null;
  realAlignment?: { score?: number } | null;
  scores?: { confidence?: number } | null;
  fallbackEvaluation?: { confidence?: number } | null;
  exactEdits?: Array<{ edit?: string }> | null;
  whereToStart?: { steps?: string[] } | null;
  coachingRoadmap?: Array<{ actions?: string[] }> | null;
  nextSteps?: string[] | null;
}

/**
 * One row of the history list. Deliberately excludes the full `evaluation`
 * payload — the overview renders from these fields alone, so listing a hundred
 * entries doesn't ship a hundred full analyses to the browser.
 */
export interface DecisionLayerHistoryEntry {
  id: string;
  media_type: DecisionLayerMediaType;
  content_name: string;
  file_names: string[];
  decision: DecisionVerdict | null;
  headline: string | null;
  readiness_score: number | null;
  confidence: number | null;
  alignment_score: number | null;
  top_pain_point: string | null;
  key_recommendations: string[];
  readiness_axes: StoredReadinessAxis[];
  created_at: string;
}

/** A history entry opened in full: the overview fields plus the whole payload. */
export interface DecisionLayerHistoryDetail extends DecisionLayerHistoryEntry {
  evaluation: Evaluation;
  creator_context: Record<string, unknown> | null;
  credit_cost: number | null;
}

/** The columns the list query selects — everything but the heavy jsonb. */
export const HISTORY_LIST_COLUMNS =
  "id, media_type, content_name, file_names, decision, headline, readiness_score, confidence, alignment_score, top_pain_point, key_recommendations, readiness_axes, created_at";

export const HISTORY_DETAIL_COLUMNS = `${HISTORY_LIST_COLUMNS}, evaluation, creator_context, credit_cost`;

const MEDIA_LABELS: Record<DecisionLayerMediaType, string> = {
  image: "Image",
  video: "Video",
  audio: "Audio",
  text: "Text",
};

/** 0–100, or null when the payload carries nothing usable. */
function clampScore(value: unknown): number | null {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return null;
  return Math.max(0, Math.min(100, Math.round(numeric)));
}

/**
 * What the creator calls this piece of work.
 *
 * The primary upload's filename is what they recognise six months later, so it
 * wins; the evaluation's own title is the fallback for a run whose filename is
 * missing or meaningless (`clipboard.png`, `Untitled`).
 */
export function deriveContentName(
  fileNames: string[],
  evaluation: Pick<EvaluationSummarySource, "title">,
  mediaType: DecisionLayerMediaType,
): string {
  const primary = fileNames.find((name) => name && name.trim().length > 0);
  const stripped = primary?.replace(/\.[a-z0-9]{1,8}$/i, "").trim();

  if (stripped && !/^(untitled|image|clipboard|download|file)$/i.test(stripped)) {
    return stripped.slice(0, 200);
  }

  const title = evaluation.title?.trim();
  if (title) return title.slice(0, 200);

  return `${MEDIA_LABELS[mediaType]} evaluation`;
}

/**
 * The short recommendation summary the overview card shows.
 *
 * Pulled in the order a creator would act on them: the concrete edits first,
 * then the roadmap's opening phase, then the generic next steps. Capped at
 * three because the card is a scanning surface — the full list is one click
 * away in the entry itself.
 */
export function deriveKeyRecommendations(
  evaluation: EvaluationSummarySource,
): string[] {
  const candidates: string[] = [];

  for (const edit of evaluation.exactEdits ?? []) {
    if (edit?.edit) candidates.push(edit.edit);
  }

  if (candidates.length < 3) {
    for (const step of evaluation.whereToStart?.steps ?? []) {
      if (step) candidates.push(step);
    }
  }

  if (candidates.length < 3) {
    for (const action of evaluation.coachingRoadmap?.[0]?.actions ?? []) {
      if (action) candidates.push(action);
    }
  }

  if (candidates.length < 3) {
    for (const step of evaluation.nextSteps ?? []) {
      if (step) candidates.push(step);
    }
  }

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const candidate of candidates) {
    const cleaned = candidate.trim().replace(/\s+/g, " ");
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(cleaned.slice(0, 280));
    if (unique.length === 3) break;
  }

  return unique;
}

/**
 * The model's confidence in its own call.
 *
 * Video states it on `scores`; image, audio, and text only carry it inside the
 * legacy `fallbackEvaluation` block. Null when neither is present, so the
 * overview can show "—" instead of implying the model was 0% sure.
 */
export function deriveConfidence(
  evaluation: EvaluationSummarySource,
): number | null {
  return (
    clampScore(evaluation.scores?.confidence) ??
    clampScore(evaluation.fallbackEvaluation?.confidence)
  );
}

/** The flat overview columns, derived from one evaluation payload. */
export function summarizeEvaluation(
  evaluation: EvaluationSummarySource,
  fileNames: string[],
  mediaType: DecisionLayerMediaType,
) {
  const axes = Array.isArray(evaluation.readinessScores)
    ? evaluation.readinessScores
    : [];

  // The column is constrained to the three verdicts, so anything else the
  // model returns is stored as "no verdict" rather than failing the insert and
  // costing the creator the history entry.
  const decision = DECISION_VERDICTS.find(
    (verdict) => verdict === evaluation.decision,
  );

  return {
    content_name: deriveContentName(fileNames, evaluation, mediaType),
    decision: decision ?? null,
    headline: evaluation.title?.slice(0, 300) ?? null,
    readiness_score: clampScore(evaluation.overallReadiness),
    confidence: deriveConfidence(evaluation),
    alignment_score: clampScore(evaluation.realAlignment?.score),
    top_pain_point: evaluation.topPainPoint?.slice(0, 500) ?? null,
    key_recommendations: deriveKeyRecommendations(evaluation),
    readiness_axes: axes,
  };
}

interface RecordEvaluationInput {
  userId: string | null | undefined;
  mediaType: DecisionLayerMediaType;
  files: Array<{ name?: string }>;
  // Stored verbatim as jsonb; only the summary fields are read out of it.
  evaluation: EvaluationSummarySource & Record<string, unknown>;
  // Whatever shape the route parsed out of the form — stored as-is rather than
  // reshaped into a type that would drift from it.
  creatorContext?: object | null;
  creditCost?: number;
  /** The Enterprise client the run is filed under (20261129). */
  clientName?: string | null;
}

/**
 * Save a completed evaluation to the creator's permanent history.
 *
 * Called from the evaluate routes after the analysis succeeds. It never throws:
 * a history write that fails must not turn a paid-for evaluation into an error
 * response, so the failure is logged and the caller carries on. Anonymous runs
 * are skipped — there is no account to file them under.
 */
export async function recordDecisionLayerEvaluation({
  userId,
  mediaType,
  files,
  evaluation,
  creatorContext,
  creditCost,
  clientName,
}: RecordEvaluationInput): Promise<string | null> {
  if (!userId || userId === "anonymous") return null;

  try {
    const fileNames = files
      .map((file) => file?.name)
      .filter((name): name is string => Boolean(name));

    const { data, error } = await supabaseAdmin
      .from("decision_layer_evaluations")
      .insert({
        user_id: userId,
        media_type: mediaType,
        file_names: fileNames,
        evaluation,
        creator_context: creatorContext ?? null,
        credit_cost: creditCost ?? null,
        // Only sent when set, so history still saves before 20261129 is run.
        ...(clientName ? { client_name: clientName } : {}),
        ...summarizeEvaluation(evaluation, fileNames, mediaType),
      })
      .select("id")
      .single();

    if (error) {
      console.error("[decision-layer] history write failed", {
        userId,
        mediaType,
        error: error.message,
      });
      return null;
    }

    return data?.id ?? null;
  } catch (error) {
    console.error("[decision-layer] history write threw", {
      userId,
      mediaType,
      error: error instanceof Error ? error.message : error,
    });
    return null;
  }
}

/**
 * The caller's user id from a `Bearer <access token>` header, or null.
 *
 * History is per-creator and carries the full text of their evaluations, so
 * every history endpoint resolves the caller this way and filters on the id —
 * an entry is never addressed by id alone.
 */
export async function userIdFromAuthHeader(
  authHeader: string | null,
): Promise<string | null> {
  const token = authHeader?.replace("Bearer ", "").trim();
  if (!token) return null;

  const { data } = await supabaseAdmin.auth.getUser(token);
  return data?.user?.id ?? null;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Ids arrive from URLs, so a malformed one is a normal thing to be handed. It
 * is treated as "no such entry" rather than let through to Postgres, which
 * would reject the cast and surface as a 500.
 */
export function isEvaluationId(id: string | null | undefined): boolean {
  return Boolean(id && UUID_PATTERN.test(id));
}

/** One entry in full, scoped to its owner. Null when it isn't theirs. */
export async function loadHistoryDetail(
  id: string,
  userId: string,
): Promise<DecisionLayerHistoryDetail | null> {
  if (!isEvaluationId(id)) return null;

  const { data, error } = await supabaseAdmin
    .from("decision_layer_evaluations")
    .select(HISTORY_DETAIL_COLUMNS)
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return (data as DecisionLayerHistoryDetail | null) ?? null;
}
