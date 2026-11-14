// The metadata file delivered with a remix version: what it was made from,
// how, and how it was checked. Pure. Never includes storage paths, signed
// URLs, prompts (they describe people), user ids or provider secrets.

import type { Blueprint } from "./blueprintRules.ts";
import { overallFidelity, weakestElement } from "./checkRules.ts";

export const METADATA_SCHEMA = "kaizora.remix.version/1";

export type MetadataInput = {
  version: {
    id: string;
    number: number | null;
    label: string | null;
    media_type: string;
    parent_version_id: string | null;
    created_at: string;
    validation: Record<string, { method?: string; verdict?: string; reason?: string; score?: number }>;
    saved_asset_id: string | null;
  };
  blueprintId: string | null;
  blueprint: Blueprint | null;
  job: {
    id: string;
    status: string;
    attempts: number;
    auto_retries_used: number;
    reserved_credits: number;
    charged_credits: number;
    created_at: string;
    finished_at: string | null;
  } | null;
  steps: Array<{
    kind: string;
    attempt: number;
    provider: string | null;
    model: string | null;
    /** Step output; a generate step may record { fallback_from: [...] }. */
    output?: unknown;
    status: string;
    started_at: string;
    finished_at: string | null;
  }>;
  /** The project's references now (some may have been removed since). */
  references: Array<{
    id: string;
    role: string;
    position: number;
    media_type: string;
    ownership: string;
    source_asset_id: string | null;
    duration_seconds: number | null;
    voice_consent: string | null;
    rights_confirmed_at: string | null;
  }>;
};

/** The models a generate step switched away from, from its recorded output. */
/** What made a try (generation.ts `made`), read back from its step output; null when not recorded. */
export function madeOf(output: unknown): { model: string; pictureIds: string[]; note: string | null } | null {
  const made = output && typeof output === "object" ? (output as { made?: unknown }).made : undefined;
  if (!made || typeof made !== "object") return null;
  const m = made as { model?: unknown; pictureIds?: unknown; note?: unknown };
  if (typeof m.model !== "string") return null;
  return {
    model: m.model,
    pictureIds: Array.isArray(m.pictureIds) ? m.pictureIds.filter((x): x is string => typeof x === "string").slice(0, 12) : [],
    note: typeof m.note === "string" && m.note.trim() ? m.note : null,
  };
}

export function fallbackFromOf(output: unknown): string[] {
  const list = output && typeof output === "object" ? (output as { fallback_from?: unknown }).fallback_from : undefined;
  return Array.isArray(list) ? list.filter((m): m is string => typeof m === "string").slice(0, 5) : [];
}

export function buildVersionMetadata(input: MetadataInput, generatedAt: string) {
  const bp = input.blueprint;
  const current = new Map(input.references.map((r) => [r.id, r]));
  const generations = input.steps.filter((s) => s.kind === "generate");
  const chosen = [...generations].reverse().find((s) => s.status === "done") ?? generations.at(-1) ?? null;

  return {
    schema: METADATA_SCHEMA,
    generatedAt,
    version: {
      id: input.version.id,
      number: input.version.number,
      label: input.version.label,
      mediaType: input.version.media_type,
      parentVersionId: input.version.parent_version_id,
      createdAt: input.version.created_at,
      savedToLibraryAssetId: input.version.saved_asset_id,
    },
    // As used when this version was made (from the blueprint), with today's rights info.
    references: (bp?.sources ?? []).map((s) => {
      const ref = current.get(s.referenceId);
      return {
        referenceId: s.referenceId,
        role: s.role,
        priority: s.priority ?? null,
        media: s.media,
        position: s.position + 1,
        ...(ref
          ? {
              ownership: ref.ownership,
              libraryAssetId: ref.source_asset_id,
              durationSeconds: ref.duration_seconds,
              rightsConfirmed: ref.ownership === "external" ? Boolean(ref.rights_confirmed_at) : null,
              voiceConsent: ref.voice_consent,
            }
          : { removedSince: true }),
      };
    }),
    blueprint: bp
      ? {
          id: input.blueprintId,
          preset: bp.preset ?? null,
          workflow: bp.workflow ?? null,
          keep: Object.keys(bp.preserve ?? {}),
          change: bp.modify ?? {},
          add: bp.create ?? [],
          texts: bp.texts ?? [],
          direction: bp.instruction ?? "",
          fidelity: bp.fidelity,
          output: bp.output,
          warnings: (bp.conflicts ?? []).filter((c) => c.severity === "warning").map((c) => c.message),
          limitations: bp.limitations ?? [],
          threshold: bp.threshold ?? 80,
          campaign: bp.campaign ?? null,
        }
      : null,
    generation: {
      provider: chosen?.provider ?? null,
      model: chosen?.model ?? null,
      /** Models tried first that failed (outage or their own input limits), so another model made it. */
      fallbackFrom: fallbackFromOf(chosen?.output),
      attempts: generations.length,
      automaticRetries: input.job?.auto_retries_used ?? 0,
      startedAt: input.job?.created_at ?? null,
      finishedAt: input.job?.finished_at ?? null,
    },
    validation: Object.fromEntries(
      Object.entries(input.version.validation ?? {}).map(([element, r]) => [
        element,
        { method: r.method ?? null, verdict: r.verdict ?? "not_evaluated", score: r.score ?? null, reason: r.reason ?? null },
      ]),
    ),
    // §30 consistency score: mean of the AI ratings (an AI judgement, not a measurement).
    consistency: {
      overall: overallFidelity(input.version.validation),
      weakest: weakestElement(input.version.validation),
      basis: "ai_rating_0_100",
    },
    credits: input.job
      ? { reserved: input.job.reserved_credits, charged: input.job.charged_credits }
      : null,
  };
}

export type VersionMetadata = ReturnType<typeof buildVersionMetadata>;
