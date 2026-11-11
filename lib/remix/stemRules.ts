// Stems of a finished audio result: AI separation (fal-ai/demucs) into
// vocals, drums, bass and other (6-stem mode adds guitar and piano). They are
// separated from the existing mix, never regenerated, so some bleed between
// stems is normal and is said so. Pure (no server imports).

export const STEM_MODES = {
  four: { model: "htdemucs", stems: ["vocals", "drums", "bass", "other"] },
  six: { model: "htdemucs_6s", stems: ["vocals", "drums", "bass", "guitar", "piano", "other"] },
} as const;

export type StemMode = keyof typeof STEM_MODES;
export type StemName = "vocals" | "drums" | "bass" | "other" | "guitar" | "piano";
export const ALL_STEMS: readonly StemName[] = ["vocals", "drums", "bass", "guitar", "piano", "other"];

/** Longest result we split (a run must finish well inside the route's time limit). */
export const MAX_STEM_SECONDS = 360;

export const STEMS_ACTION_KEY = "remix_project_stems";

export const STEMS_NOTE =
  "Stems are separated from this mix by AI, not regenerated: expect some bleed between them. Guitar and piano (6 stems) are less clean than vocals and drums.";

export function isStemMode(value: unknown): value is StemMode {
  return value === "four" || value === "six";
}

export function isStemName(value: unknown): value is StemName {
  return typeof value === "string" && (ALL_STEMS as readonly string[]).includes(value);
}

/** Stems live next to their version: `<owner>/stems/<versionId>/<stem>.mp3`. */
export function stemFolder(ownerId: string, versionId: string): string {
  return `${ownerId}/stems/${versionId}`;
}

export function stemPath(ownerId: string, versionId: string, stem: StemName): string {
  return `${stemFolder(ownerId, versionId)}/${stem}.mp3`;
}

/** Folder key for a reference's stems (kept apart from version ids). */
export function referenceStemKey(referenceId: string): string {
  return `ref-${referenceId}`;
}

/**
 * A split in progress holds this marker file. Storage refuses to create a file
 * that already exists, so only one request (on any server) can hold it.
 */
export function stemLockPath(ownerId: string, versionId: string): string {
  return `${stemFolder(ownerId, versionId)}/.lock`;
}

/** A marker older than this is from a run that died (the route stops at 5 minutes). */
export const STEM_LOCK_STALE_MS = 10 * 60 * 1000;

export function isStaleStemLock(lockedAt: unknown, now: number): boolean {
  const at = typeof lockedAt === "string" ? Date.parse(lockedAt) : NaN;
  return !Number.isFinite(at) || now - at > STEM_LOCK_STALE_MS;
}

/** Library copy of a stem, beside the saved asset's file in the assets bucket. */
export function libraryStemPath(ownerId: string, assetId: string, stem: StemName): string {
  return `remixed/${ownerId}/${assetId}_stems/${stem}.mp3`;
}

/** "vocals.mp3" → "vocals"; anything else → null. */
export function stemFromFile(name: string): StemName | null {
  const m = /^([a-z]+)\.mp3$/.exec(name);
  return m && isStemName(m[1]) ? m[1] : null;
}

/** Request body for fal-ai/demucs (verified on fal.ai 2026-10-28). */
export function buildDemucsInput(audioUrl: string, mode: StemMode) {
  const m = STEM_MODES[mode];
  return { audio_url: audioUrl, model: m.model, stems: [...m.stems], output_format: "mp3" as const };
}

/**
 * The stem URLs from a fal-ai/demucs response. Every requested stem must be
 * present as an https URL, or the run counts as failed (and is refunded).
 */
export function parseDemucsOutput(data: unknown, mode: StemMode): { ok: true; urls: Array<[StemName, string]> } | { ok: false; error: string } {
  const o = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  const urls: Array<[StemName, string]> = [];
  for (const stem of STEM_MODES[mode].stems) {
    const file = o[stem] as { url?: unknown } | undefined;
    const url = typeof file?.url === "string" ? file.url : "";
    if (!/^https:\/\//.test(url)) return { ok: false, error: `The stem splitter returned no ${stem} track.` };
    urls.push([stem, url]);
  }
  return { ok: true, urls };
}

export function sortStems<T extends { stem: StemName }>(stems: T[]): T[] {
  return [...stems].sort((a, b) => ALL_STEMS.indexOf(a.stem) - ALL_STEMS.indexOf(b.stem));
}
