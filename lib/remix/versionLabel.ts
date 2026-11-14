// A short name for a new version, taken from the creator's own prompt, so no
// result is left as "Name this version". The creator can rename it. Pure.

const MAX_LABEL = 48;

export function autoVersionLabel(instruction: string | null | undefined): string | null {
  // A full brief (Enhance) opens with its "FORMAT:" label: the name starts after it.
  const text = (instruction ?? "").replace(/\s+/g, " ").trim().replace(/^FORMAT:\s*/i, "");
  if (!text) return null;
  // The first sentence, cut at a word boundary.
  const first = text.split(/(?<=[.!?])\s/)[0].replace(/[.!?,;:]+$/, "");
  if (first.length <= MAX_LABEL) return capitalise(first);
  const cut = first.slice(0, MAX_LABEL + 1);
  const atWord = cut.slice(0, Math.max(cut.lastIndexOf(" "), 20)).replace(/[\s,;:–-]+$/, "");
  return capitalise(atWord) + "…";
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const DEFAULT_PROJECT_TITLE = "Untitled remix";
const MAX_TITLE = 40;

/**
 * A project name from its first request, so no project stays "Untitled remix":
 * file numbers (#1), a short lead-in ("Motion swap on video #1:") and
 * "Make a/an" are dropped; cut at a word. Null when nothing is left.
 */
export function autoProjectTitle(instruction: string | null | undefined): string | null {
  let text = (instruction ?? "").replace(/\s+/g, " ").trim();
  const colon = text.indexOf(":");
  if (colon > 0 && text.slice(0, colon).split(" ").length <= 5) text = text.slice(colon + 1).trim();
  text = text
    .split(/(?<=[.!?])\s/)[0]
    .replace(/\((?:[^)]*)\)/g, "")
    .replace(/\b(?:from |in |of )?(?:video|photo|image|reference|file)?\s*#\d+\b/gi, "")
    .replace(/^(?:please\s+)?(?:make|create|generate)\s+(?:me\s+)?(?:an?|the)?\s*/i, "")
    .replace(/\s+([,.;:])/g, "$1")
    .replace(/\s+/g, " ")
    .replace(/[.!?,;:\s]+$/, "")
    .trim();
  if (text.length < 3) return null;
  if (text.length <= MAX_TITLE) return capitalise(text);
  const cut = text.slice(0, MAX_TITLE + 1);
  let title = cut.slice(0, Math.max(cut.lastIndexOf(" "), 16)).replace(/[\s,;:–-]+$/, "");
  // Never end on a small word ("…of the", "…in his").
  while (/\s(?:a|an|the|of|in|on|at|to|for|with|and|or|his|her|their|its|my|your|from|by|into)$/i.test(title)) title = title.replace(/\s\S+$/, "");
  return capitalise(title);
}
