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

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The saved library items a written brief names, word for word (Charles 2026-11-27: "The agent is no longer
 * able to pull in elements"). An Enhanced prompt is planned without the agent, so add_from_library never ran
 * and "Cleo" was made from words as a stranger. Whole names only, ignoring case; a name inside a longer one
 * that is also named ("Kaela" in "Young Kaela") is the longer one; a name two items share ("VIVA FORM", a
 * product and an outfit) is left to the creator, as closestLibraryItem does.
 */
export function namedInText<T extends LibraryItem>(text: string, items: readonly T[]): T[] {
  const lower = ` ${String(text ?? "").toLowerCase()} `;
  const counts = new Map<string, number>();
  for (const i of items) if (nameKey(i.name)) counts.set(nameKey(i.name), (counts.get(nameKey(i.name)) ?? 0) + 1);
  const found: Array<{ item: T; at: number[]; len: number }> = [];
  for (const item of items) {
    const key = nameKey(item.name);
    if (!key || counts.get(key) !== 1) continue;
    const at = [...lower.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${escape(key)}(?![\\p{L}\\p{N}])`, "gu"))].map((m) => m.index ?? 0);
    if (at.length) found.push({ item, at, len: key.length });
  }
  // Each mention belongs to the longest name covering it.
  return found
    .filter((f) => f.at.some((start) => !found.some((g) => g.len > f.len && g.at.some((s) => s <= start && start + f.len <= s + g.len))))
    .map((f) => f.item);
}

/**
 * Enhance's line about the library: the saved names a request may use, to be kept word for word so the
 * studio finds them when the brief is made (Charles's "10 Hand Bag" came back as "product 10", 2026-11-27).
 */
export function enhanceLibraryLine(items: readonly LibraryItem[], projectNames: readonly string[]): string | null {
  const here = new Set(projectNames.map(nameKey));
  const missing = items.filter((i) => i.name.trim() && !here.has(nameKey(i.name))).slice(0, LIBRARY_NAMES_MAX);
  if (!missing.length) return null;
  return `Creator's saved library (not in this project yet; the studio adds any the brief names before it makes the video). When the request uses one of these, write its name exactly as here, never "product 10", "the reference" or a description in its place: ${missing
    .map((i) => `"${i.name.trim().slice(0, 60).replace(/"/g, "'")}" (${i.kind})`)
    .join(", ")}`;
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
