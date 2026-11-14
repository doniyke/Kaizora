// How many pictures a project may hold (Charles 2026-11-12: "it should only allow you to add up
// to the max to avoid this"). A project with more pictures than a video can use was accepted,
// then every video request failed with "too many references" until the creator found which to
// remove. Pictures are counted the way the model gets them (sheetRules.ts modelReferences): a
// character or product with a sheet counts as its sheet and one photo, not every angle.
// Pure (no server imports).

import { modelReferences } from "./sheetRules.ts";
import { VIDEO_REFERENCE_LIMITS } from "./blueprintRules.ts";

/** The most pictures a project holds: the most a video can use. */
export const MAX_PROJECT_PICTURES = VIDEO_REFERENCE_LIMITS.images;

type Ref = { id: string; role: string; position: number; media_type: string; dna?: unknown };

const pictures = (refs: readonly Ref[]) => modelReferences(refs).filter((r) => r.media_type === "image").length;

/** Why these pictures can't be added, or null when they fit. Never blocks a change that doesn't add to the count. */
export function pictureLimitProblem(existing: readonly Ref[], adding: readonly Ref[]): string | null {
  const before = pictures(existing);
  const after = pictures([...existing, ...adding]);
  if (after <= MAX_PROJECT_PICTURES || after <= before) return null;
  const room = Math.max(0, MAX_PROJECT_PICTURES - before);
  return room === 0
    ? `This project already has ${before} pictures, the most a video can use. Remove one with the bin on its element, then add this.`
    : `A video can use up to ${MAX_PROJECT_PICTURES} pictures and this project has ${before}, so there's room for ${room} more (this adds ${after - before}). Remove one with the bin on its element first.`;
}

/** True when this file is already in the project (the same vault asset, or the same stored file). */
export function isDuplicateReference(
  existing: ReadonlyArray<{ source_asset_id?: string | null; storage_bucket?: string | null; storage_path?: string | null }>,
  adding: { source_asset_id?: string | null; storage_bucket?: string | null; storage_path?: string | null },
): boolean {
  return existing.some(
    (r) =>
      (adding.source_asset_id && r.source_asset_id === adding.source_asset_id) ||
      (adding.storage_path && r.storage_bucket === adding.storage_bucket && r.storage_path === adding.storage_path),
  );
}
