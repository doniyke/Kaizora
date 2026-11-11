// No silent fallback (master prompt §8): when a backup model or method made a
// result, the creator is told in plain words. The raw entries stay in the
// version metadata (generation.fallbackFrom). Pure.

export const VIDEO_EDIT_UNAVAILABLE = "video edit (unavailable)";
export const TALKING_AVATAR_UNAVAILABLE = "talking avatar (unavailable)";

/** One short line for the result, or null when the first choice made it. */
export function fallbackNote(fallbackFrom: readonly string[]): string | null {
  if (!fallbackFrom.length) return null;
  if (fallbackFrom.includes(VIDEO_EDIT_UNAVAILABLE)) {
    return "Your video couldn't be edited this time, so a new video was made from it: it may differ more from the original.";
  }
  if (fallbackFrom.includes(TALKING_AVATAR_UNAVAILABLE)) {
    return "The lip-sync model was unavailable, so this video was made another way: the mouth may not match the words.";
  }
  if (fallbackFrom.some((f) => /likeness/i.test(f))) {
    return "The first video model refused the person's photo, so a second model made this video.";
  }
  return "The first-choice model was unavailable, so a backup model made this result.";
}
