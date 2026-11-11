// Ad-type cards on the studio's start screen (Charles 2026-11-09: "the image
// and video cards below the text box ... the different types of ads auto
// populate with different versions"). Each card plays the creator's own
// versions of that ad type in turn; a type they have not made yet shows a
// Kaizora-made example. Pure (no server imports).

import { AD_FORMATS, isAdFormat, type AdFormat } from "./adFormatRules.ts";

export type ShowcaseItem = { versionId: string; projectId: string; mediaType: "image" | "video"; url: string };

/** Kaizora-made example per ad type (public/remix/showcase): a short muted loop and its poster. */
export const AD_EXAMPLES: Record<AdFormat, { video: string; poster: string }> = Object.fromEntries(
  AD_FORMATS.map((f) => [f, { video: `/remix/showcase/${f}.mp4`, poster: `/remix/showcase/${f}.jpg` }]),
) as Record<AdFormat, { video: string; poster: string }>;

/** How many of the creator's own versions each card cycles through. */
export const SHOWCASE_PER_TYPE = 4;

type Row = { id: string; project_id: string; media_type: string; output_path: string | null; blueprint_id: string | null };

/**
 * Newest-first versions grouped by the ad type their blueprint was made with.
 * Only finished pictures and videos count; at most `perType` per type.
 */
export function groupByAdFormat(
  rows: Row[],
  adFormatOf: (blueprintId: string) => unknown,
  perType = SHOWCASE_PER_TYPE,
): Partial<Record<AdFormat, Row[]>> {
  const out: Partial<Record<AdFormat, Row[]>> = {};
  for (const r of rows) {
    if (!r.output_path || !r.blueprint_id || (r.media_type !== "image" && r.media_type !== "video")) continue;
    const f = adFormatOf(r.blueprint_id);
    if (!isAdFormat(f)) continue;
    const list = (out[f] ??= []);
    if (list.length < perType) list.push(r);
  }
  return out;
}
