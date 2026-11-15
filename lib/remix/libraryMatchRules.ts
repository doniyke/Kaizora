// Named elements for the studio agent (Charles 2026-11-15: "In this voice mode I say use Maya as the
// character use Vavo as the product in a 15 second UGC ad. The agent should handle that no
// problem"). The agent reads each element's name, sees what is in the creator's library but not yet
// in the project, and matches a name that speech typing may have misheard. Pure.

import { nameKey } from "./sheetRules.ts";

export type LibraryItem = { id: string; name: string; kind: string };

/** Library names shown to the agent per message. */
export const LIBRARY_NAMES_MAX = 40;

/** The name a creator gave an element (its pictures and sheet carry it), or null. */
export function elementName(dna: unknown): string | null {
  const name = (dna as { name?: unknown } | null)?.name;
  return typeof name === "string" && name.trim() ? name.trim().slice(0, 60) : null;
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return row[b.length];
}

/**
 * The library item the creator meant: the same name, the only one starting with what was said, or
 * the only one a letter off (two for names of six letters or more), since speech typing mishears
 * names ("Javo" for "Vavo"). Null when nothing fits or two fit equally.
 */
export function closestLibraryItem<T extends LibraryItem>(said: string, items: readonly T[]): T | null {
  const key = nameKey(said).replace(/^the\s+/, "");
  if (!key) return null;
  const exact = items.filter((i) => nameKey(i.name) === key);
  if (exact.length) return exact.length === 1 ? exact[0] : null;
  const starts = items.filter((i) => nameKey(i.name).startsWith(key) || key.startsWith(nameKey(i.name)));
  if (starts.length === 1) return starts[0];
  const allowed = key.length >= 6 ? 2 : 1;
  const scored = items.map((i) => ({ i, d: distance(key, nameKey(i.name)) })).filter((s) => s.d <= allowed);
  if (!scored.length) return null;
  const best = Math.min(...scored.map((s) => s.d));
  const top = scored.filter((s) => s.d === best);
  return top.length === 1 ? top[0].i : null;
}

/** The agent's line about the library: what the creator saved and this project doesn't have yet. */
export function libraryContextLine(items: readonly LibraryItem[], projectNames: readonly string[]): string | null {
  const here = new Set(projectNames.map(nameKey));
  const missing = items.filter((i) => i.name.trim() && !here.has(nameKey(i.name))).slice(0, LIBRARY_NAMES_MAX);
  if (!missing.length) return null;
  return `Creator's saved library, not in this project yet (add one with add_from_library before planning with it): ${missing
    .map((i) => `"${i.name.trim().slice(0, 60).replace(/"/g, "'")}" (${i.kind})`)
    .join(", ")}`;
}
