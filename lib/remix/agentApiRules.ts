// Contract for external agents (MCP now, CLI later): input schemas, the
// estimate → confirm rule (Option A), and output shaping that only lets safe
// fields out (no storage paths, owner ids or raw provider errors).
// See docs/remix-mcp-contract.md. Pure, so it is tested directly.

import { z } from "zod";
import { CAPTION_LANGUAGES } from "./captionRules.ts";
import { DUB_LANGUAGES } from "./dubRules.ts";
import { MAX_SCRIPT_CHARS, NARRATION_LANGUAGES, NARRATION_VOICES } from "./narrationRules.ts";
import { VARIANT_RATIOS } from "./variantRules.ts";

const UUID = z.string().uuid();

// ── Inputs ──────────────────────────────────────────────────────────────────
export const listProjectsInput = z.object({ limit: z.number().int().min(1).max(50).default(20) }).strict();
export const projectInput = z.object({ project_id: UUID }).strict();
export const jobInput = z.object({ job_id: UUID }).strict();
export const versionInput = z.object({ project_id: UUID, version_id: UUID }).strict();

/** Option A step 2: the agent must repeat the exact estimate it was shown. */
export const confirmJobInput = z
  .object({
    project_id: UUID,
    plan_id: UUID,
    confirm: z.literal(true),
    expected_max_credits: z.number().int().min(0),
    idempotency_key: z.string().regex(/^[A-Za-z0-9_-]{16,100}$/, "Use 16–100 letters, digits, - or _."),
    parent_version_id: UUID.optional(),
  })
  .strict();
export type ConfirmJobInput = z.infer<typeof confirmJobInput>;

export type ConfirmCheck = { ok: true } | { ok: false; reason: string };

/**
 * Option A (estimate → explicit confirm): credits are reserved only when the
 * agent confirms the exact amount the stored plan was estimated at. A price
 * change since the estimate means the agent has to estimate again.
 */
export function checkConfirmation(storedEstimate: number | null | undefined, expected: number): ConfirmCheck {
  if (typeof storedEstimate !== "number" || !Number.isFinite(storedEstimate)) {
    return { ok: false, reason: "This plan has no estimate. Call estimate_remix_job first." };
  }
  if (storedEstimate !== expected) {
    return {
      ok: false,
      reason: `The plan's estimate is ${storedEstimate} credits, not ${expected}. Show the user the current estimate and confirm that amount.`,
    };
  }
  return { ok: true };
}

// ── Outputs ─────────────────────────────────────────────────────────────────
type Row = Record<string, unknown>;
const pick = <K extends string>(row: Row, keys: readonly K[]) =>
  Object.fromEntries(keys.filter((k) => k in row).map((k) => [k, row[k] ?? null])) as Record<K, unknown>;

const PROJECT_FIELDS = ["id", "title", "source", "client_name", "initial_instruction", "created_at", "updated_at"] as const;
export const shapeProject = (p: Row) => pick(p, PROJECT_FIELDS);

const REFERENCE_FIELDS = ["id", "role", "position", "media_type", "ownership", "duration_seconds", "dna_status", "dna", "preview_url"] as const;
/** References without storage paths, owner ids or internal errors; voice consent only as yes/no. */
export function shapeReference(r: Row) {
  return { ...pick(r, REFERENCE_FIELDS), voice_consent_given: Boolean(r.voice_consent) };
}

const TERMINAL = new Set(["done", "failed", "cancelled"]);
const NEXT_ACTION: Record<string, string> = {
  queued: "Waiting to start. Check again in a few seconds.",
  running: "Generating. Check again in 10–30 seconds.",
  checking: "Checking the result against what you asked to keep.",
  correcting: "Automatically retrying a weak kept element (already included in the estimate).",
  done: "Ready. Call get_remix_result with the version_id.",
  failed: "Failed. Reserved credits were refunded. Read status_detail for the reason.",
  cancelled: "Cancelled. Reserved credits were refunded.",
};

/** Truthful job status: the creator-facing detail, never the raw provider error. */
export function shapeJob(job: Row, versionId: string | null) {
  const status = String(job.status ?? "queued");
  return {
    ...pick(job, ["id", "project_id", "status", "status_detail", "reserved_credits", "charged_credits", "auto_retries_used", "created_at", "finished_at"] as const),
    finished: TERMINAL.has(status),
    version_id: versionId,
    next_action: NEXT_ACTION[status] ?? "Check again shortly.",
  };
}

/** One version's result: signed link, checks and limits. */
export function shapeResult(detail: { version: Row; limitations?: unknown[] }) {
  return {
    ...pick(detail.version, ["id", "label", "media_type", "parent_version_id", "created_at", "saved_asset_id", "validation", "checks"] as const),
    output_url: detail.version.preview_url ?? null,
    output_url_note: "Signed link; it expires. Download promptly or call get_remix_result again.",
    limitations: detail.limitations ?? [],
  };
}

// ── Actions (remix:write) ───────────────────────────────────────────────────
/** `client`: the agency client the project is for (required for keys limited to several clients). */
export const createProjectInput = z.object({ title: z.string().trim().max(200).optional(), client: z.string().trim().max(80).optional() }).strict();

/** File types an agent may upload as a reference, with the extension stored. */
export const AGENT_UPLOAD_TYPES = {
  "image/jpeg": { ext: "jpg", media: "image" },
  "image/png": { ext: "png", media: "image" },
  "image/webp": { ext: "webp", media: "image" },
  "video/mp4": { ext: "mp4", media: "video" },
  "video/quicktime": { ext: "mov", media: "video" },
  "audio/mpeg": { ext: "mp3", media: "audio" },
  "audio/wav": { ext: "wav", media: "audio" },
  "audio/mp4": { ext: "m4a", media: "audio" },
} as const;
export type AgentUploadType = keyof typeof AGENT_UPLOAD_TYPES;

/** Same limits as the web studio (images and audio 20MB, video 50MB). */
export const AGENT_UPLOAD_MAX_BYTES = { image: 20 * 1024 * 1024, video: 50 * 1024 * 1024, audio: 20 * 1024 * 1024 } as const;

export const referenceUploadInput = z
  .object({
    project_id: UUID,
    content_type: z.enum(Object.keys(AGENT_UPLOAD_TYPES) as [AgentUploadType, ...AgentUploadType[]]),
  })
  .strict();

/** The caller's own folder; the name is random so an agent can't overwrite anything. */
export function agentUploadPath(ownerId: string, contentType: AgentUploadType, randomId: string): string {
  return `${ownerId}/agent-${randomId}.${AGENT_UPLOAD_TYPES[contentType].ext}`;
}

/** Why an uploaded file is too big for its media type, or null. */
export function uploadSizeProblem(media: string, sizeBytes: number): string | null {
  const max = AGENT_UPLOAD_MAX_BYTES[media as keyof typeof AGENT_UPLOAD_MAX_BYTES];
  if (!max) return "Only images, videos and audio can be references.";
  return sizeBytes > max ? `${media} references must be ${max / 1024 / 1024}MB or smaller.` : null;
}

export const addReferenceInput = z
  .object({
    project_id: UUID,
    /** A Kaizora asset the caller owns or has remix rights to. */
    asset_id: UUID.optional(),
    /** A file in the caller's own agency library (search_library / get_asset). */
    library_asset_id: UUID.optional(),
    /** The upload_path returned by create_reference_upload, after the file was PUT there. */
    upload_path: z.string().max(300).optional(),
    rights_confirmed: z.boolean().optional(),
    role: z.string().max(40).optional(),
    voice_consent: z.enum(["self", "written_consent"]).optional(),
  })
  .strict()
  .refine((v) => [v.asset_id, v.library_asset_id, v.upload_path].filter(Boolean).length === 1, {
    message: "Give exactly one of asset_id, library_asset_id or upload_path.",
  });

/** The agency library's own usage-rights warnings, readable (unknown flags kept as-is). */
export function describeRightsFlags(flags: unknown, labels: Record<string, string>): string[] {
  return (Array.isArray(flags) ? flags : []).filter((f): f is string => typeof f === "string").map((f) => labels[f] ?? f);
}

export const analyzeReferenceInput = z.object({ project_id: UUID, reference_id: UUID }).strict();

/** Plan fields an agent can change in a revision (the same as the studio's plan). */
export const revisionInput = z
  .object({
    project_id: UUID,
    version_id: UUID,
    changes: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

const REVISABLE = ["keep", "change", "add", "texts", "instruction", "fidelity", "threshold", "output", "preset"] as const;

/**
 * A revision starts from the version's own plan; each field the agent sends
 * replaces that field (the result is validated again like any new plan).
 */
export function mergeRevision(base: Record<string, unknown> | null, changes: Record<string, unknown>): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...(base ?? {}) };
  for (const key of REVISABLE) if (key in changes) merged[key] = changes[key];
  // A revision is its own run: never carry over a campaign tag.
  delete merged.campaign;
  return merged;
}

export const unknownRevisionFields = (changes: Record<string, unknown>) =>
  Object.keys(changes).filter((k) => !(REVISABLE as readonly string[]).includes(k));

// ── Paid extras: stems and upscaling (same estimate → confirm rule as jobs) ──
/** Without confirm the tool only returns the price; with it, the exact price must be repeated. */
const paidConfirm = {
  confirm: z.literal(true).optional(),
  expected_credits: z.number().int().min(0).optional(),
};
const confirmPair = (v: { confirm?: true; expected_credits?: number }) => (v.confirm === undefined) === (v.expected_credits === undefined);
const PAIR_MESSAGE = "Send confirm: true together with expected_credits (the price you were shown), or neither to get the price.";

export const stemsInput = z
  .object({
    project_id: UUID,
    /** A finished audio result, or an audio reference of the project (exactly one). */
    version_id: UUID.optional(),
    reference_id: UUID.optional(),
    mode: z.enum(["four", "six"]).default("four"),
    ...paidConfirm,
  })
  .strict()
  .refine((v) => (v.version_id ? 1 : 0) + (v.reference_id ? 1 : 0) === 1, { message: "Give exactly one of version_id or reference_id." })
  .refine(confirmPair, { message: PAIR_MESSAGE });

export const upscaleInput = z
  .object({
    project_id: UUID,
    version_id: UUID,
    /** Video: level + target. Image: factor. */
    level: z.enum(["standard", "premium"]).optional(),
    target: z.enum(["1080p", "4k"]).optional(),
    factor: z.union([z.literal(2), z.literal(4)]).optional(),
    ...paidConfirm,
  })
  .strict()
  .refine((v) => (v.factor !== undefined) !== (v.level !== undefined || v.target !== undefined), {
    message: "Give factor (2 or 4) for an image, or level and target for a video.",
  })
  .refine(confirmPair, { message: PAIR_MESSAGE });

// ── Captions, voice cleanup, sound separation, dubbing, narration ──
const oneTarget = (v: { version_id?: string; reference_id?: string }) => (v.version_id ? 1 : 0) + (v.reference_id ? 1 : 0) === 1;
const ONE_TARGET = "Give exactly one of version_id or reference_id.";

export const captionsInput = z
  .object({
    project_id: UUID,
    version_id: UUID,
    language: z.enum(CAPTION_LANGUAGES).default("auto"),
    burn: z.boolean().default(true),
    ...paidConfirm,
  })
  .strict()
  .refine(confirmPair, { message: PAIR_MESSAGE });

export const voiceCleanInput = z
  .object({ project_id: UUID, version_id: UUID.optional(), reference_id: UUID.optional(), ...paidConfirm })
  .strict()
  .refine(oneTarget, { message: ONE_TARGET })
  .refine(confirmPair, { message: PAIR_MESSAGE });

/** Lip sync of a video result or an uploaded clip (lipSyncRules.ts). */
export const lipSyncInput = z
  .object({ project_id: UUID, version_id: UUID.optional(), reference_id: UUID.optional(), ...paidConfirm })
  .strict()
  .refine(oneTarget, { message: ONE_TARGET })
  .refine(confirmPair, { message: PAIR_MESSAGE });

export const sfxInput = z
  .object({ project_id: UUID, version_id: UUID.optional(), reference_id: UUID.optional(), sound: z.string().min(2).max(80), ...paidConfirm })
  .strict()
  .refine(oneTarget, { message: ONE_TARGET })
  .refine(confirmPair, { message: PAIR_MESSAGE });

/** Dubbing needs the user's voice consent on every call, as in the studio. */
export const dubInput = z
  .object({
    project_id: UUID,
    version_id: UUID.optional(),
    reference_id: UUID.optional(),
    language: z.enum(DUB_LANGUAGES),
    voice_consent: z.literal(true),
    ...paidConfirm,
  })
  .strict()
  .refine(oneTarget, { message: ONE_TARGET })
  .refine(confirmPair, { message: PAIR_MESSAGE });

export const narrationInput = z
  .object({
    project_id: UUID,
    script: z.string().min(1).max(MAX_SCRIPT_CHARS),
    voice: z.enum(NARRATION_VOICES),
    language: z.enum(NARRATION_LANGUAGES).default("auto"),
    ...paidConfirm,
  })
  .strict()
  .refine(confirmPair, { message: PAIR_MESSAGE });

/** The upscale options an agent's input describes (video needs both level and target). */
export function upscaleOptionsFrom(input: { level?: string; target?: string; factor?: 2 | 4 }) {
  if (input.factor !== undefined) return { kind: "image" as const, factor: input.factor };
  return { kind: "video" as const, level: input.level ?? "standard", target: input.target ?? "4k" };
}

// ── Deliverables and project housekeeping (free; v1.0 §38 outputs) ──
/** A social size crop of a result: one of the studio's sizes (variantRules.ts). */
export const variantInput = z.object({ project_id: UUID, version_id: UUID, ratio: z.enum(VARIANT_RATIOS) }).strict();
/** The full new order: every reference of the project exactly once (the creator's priority). */
export const reorderInput = z.object({ project_id: UUID, order: z.array(UUID).min(1).max(14) }).strict();
export const removeReferenceInput = z.object({ project_id: UUID, reference_id: UUID }).strict();
/** Change a reference's role, correct its analysis (validated like the model's own), or record voice consent. */
export const updateReferenceInput = z
  .object({
    project_id: UUID,
    reference_id: UUID,
    role: z.string().max(40).optional(),
    dna: z.record(z.string(), z.unknown()).optional(),
    voice_consent: z.enum(["self", "written_consent"]).optional(),
  })
  .strict()
  .refine((v) => v.role !== undefined || v.dna !== undefined || v.voice_consent !== undefined, { message: "Give role, dna or voice_consent." });
/** The studio keeps names to 80 characters (cleanVersionLabel); longer is refused, not cut. */
export const renameVersionInput = z.object({ project_id: UUID, version_id: UUID, label: z.string().max(80) }).strict();

// ── Saved characters and products (cast) ──
export const saveToCastInput = z
  .object({ project_id: UUID, reference_ids: z.array(UUID).min(1).max(5), name: z.string().trim().min(1).max(60), kind: z.string().max(20).optional() })
  .strict();
export const addCastInput = z.object({ project_id: UUID, subject_id: UUID }).strict();
export const castAnglesInput = z.object({ subject_id: UUID, project_id: UUID, reference_ids: z.array(UUID).min(1).max(5) }).strict();
export const deleteCastInput = z.object({ subject_id: UUID }).strict();
