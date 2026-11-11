// Saved characters and products ("cast"): one person, product or style saved
// once with 1-5 photos and their analysis, then added to any project in one
// click (as leading tools do with saved characters). Pure, so it is tested
// directly.

import { z } from "zod";

export const SUBJECT_KINDS = ["character", "product", "clothing", "environment", "style", "other"] as const;
export type SubjectKind = (typeof SUBJECT_KINDS)[number];

export const MAX_SUBJECT_FILES = 5;
export const MAX_SUBJECTS_PER_USER = 50;

/** One saved photo: where it lives, where it came from, and its analysis. */
export const subjectFileSchema = z
  .object({
    storage_bucket: z.string().min(1).max(60),
    storage_path: z.string().min(1).max(500),
    source_asset_id: z.string().uuid().nullable(),
    ownership: z.enum(["owned", "licensed", "external"]),
    dna: z.unknown().nullable(),
  })
  .strict();
export type SubjectFile = z.infer<typeof subjectFileSchema>;

export const createSubjectInput = z
  .object({
    projectId: z.string().uuid(),
    referenceIds: z.array(z.string().uuid()).min(1).max(MAX_SUBJECT_FILES),
    name: z.string().trim().min(1).max(60),
    kind: z.enum(SUBJECT_KINDS).optional(),
  })
  .strict();

export const addAnglesInput = z
  .object({ projectId: z.string().uuid(), referenceIds: z.array(z.string().uuid()).min(1).max(MAX_SUBJECT_FILES) })
  .strict();

/** The kind a saved subject gets from its first reference's role. */
export function kindFromRole(role: string): SubjectKind {
  return (SUBJECT_KINDS as readonly string[]).includes(role) ? (role as SubjectKind) : "other";
}

/** Private copy of an uploaded photo, so the saved subject outlives the project it came from. */
export function savedFilePath(ownerId: string, subjectId: string, index: number, sourcePath: string): string {
  const file = sourcePath.split("/").pop() ?? "";
  const ext = (file.includes(".") ? file.split(".").pop() ?? "" : "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "png";
  return `${ownerId}/saved/${subjectId}/${index}.${ext}`;
}

/** Why these files can't be saved together, or null. Saved subjects are images only (for now). */
export function subjectFilesProblem(files: Array<{ media_type: string }>, existing = 0): string | null {
  if (files.some((f) => f.media_type !== "image")) return "Only image references can be saved as a character or product for now.";
  if (existing + files.length > MAX_SUBJECT_FILES) return `A saved character or product holds up to ${MAX_SUBJECT_FILES} photos.`;
  return null;
}

/** What the studio shows: never storage paths. */
export function shapeSubject(row: { id: string; name: string; kind: string; files: unknown; updated_at?: string }) {
  const files = Array.isArray(row.files) ? row.files : [];
  return { id: row.id, name: row.name, kind: row.kind, photos: files.length, updated_at: row.updated_at ?? null };
}
