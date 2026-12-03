// What a request asks for, read from the creator's own words: a picture or a video, and whether it is
// the NEXT clip of a video already made here.
//
// Charles 2026-11-30: "I'm requesting a video based on the previous version and it keeps generating
// images"; "Should be able to pull in the previous video version to use for reference in order to
// maintain complete consistency across video clip development. The agent should understand this."
// His three "Clip 2" requests were long, the agent ran out of time on each, and the request was planned
// as written with no output type: a project of photos then made a picture. Pure (no server imports).

type WordType = "image" | "video";

// "not a newly generated image", "Do not generate a still image, photograph, poster", "No captions":
// what is ruled out is not what is asked for. Ends at the sentence, or where the request starts again
// ("don't make a photo, make a video").
const NEGATED = /\b(?:do not|don['’]t|does not|never|not|no|without|avoid|instead of|rather than)\b[^.!?;\n]*?(?=[.!?;\n]|,\s*(?:but|just|only|make|create|generate|give|i want|i need)\b|$)/gi;

/** The request without the things it rules out. */
export function withoutNegations(text: string | null | undefined): string {
  return String(text ?? "").replace(NEGATED, " ");
}

// "still" alone is not a picture: "Cleo still walking forward".
const STILL = /\b(?:images?|photos?|photograph(?:s|y)?|pictures?|stills|still (?:image|photo|photograph|picture|frame|shot)s?|(?:a|one|as a) still|posters?|thumbnails?|png|jpe?g|headshots?|wallpapers?)\b/i;
// Not "hair clips", "35mm film" or "film grain".
const VIDEO = /\b(?:videos?|(?<!\b(?:hair|paper|tie|money)[\s-])clips?|commercials?|footage|(?:short|brand|a|the) films?|movies?|reels?|tiktoks?|animat(?:e|ed|ion)|b-?roll)\b/i;
// Only a video has a length: "10 seconds", "10-second", "Duration: 10s". Not an age or a decade ("in her 30s", "80s").
const LENGTH = /\b\d{1,3}\s*-?\s*(?:seconds?|secs?|minutes?|mins?)\b|(?<!\b(?:her|his|their|my|mid|late|early|the|in)[\s-])\b[1-4]?\d\s?s\b/i;
const MAKE = /\b(?:make|create|generate|produce|render|turn|shoot|film|design|give me|i want|i need)\b[^.!?\n]{0,80}/gi;

/** True when the creator's own words ask for a still picture. */
export function asksForStill(request: string | null | undefined): boolean {
  return STILL.test(withoutNegations(request));
}

/** A picture or a video, when the words say which; null when they don't. */
export function typeInWords(request: string | null | undefined): WordType | null {
  const words = withoutNegations(request);
  const still = STILL.test(words);
  const video = VIDEO.test(words) || LENGTH.test(words);
  if (video && !still) return "video";
  if (still && !video) return "image";
  if (!video) return null;
  // Both are named ("a 10-second video from this photo", "a poster for my video"): a length settles it,
  // then the first thing asked to be made.
  if (LENGTH.test(words)) return "video";
  for (const [phrase] of words.matchAll(MAKE)) {
    const s = phrase.search(STILL);
    const v = phrase.search(VIDEO);
    if (s < 0 && v < 0) continue;
    // "turn this photo into a video": what it becomes comes last.
    if (/^turn\b/i.test(phrase)) return v > s ? "video" : "image";
    return v >= 0 && (s < 0 || v < s) ? "video" : "image";
  }
  return null;
}

const EARLIER = String.raw`(?:clip|version|video|scene|shot|frames?|part|v\d)`;
const CONTINUES = [
  // "Continue seamlessly from the final frame of Clip 1", "CONTINUATION OF CLIP 1", "continues her walk from the previous clip"
  new RegExp(String.raw`\bcontinu(?:e|es|ing|ation)\b[^.!?\n]{0,60}\b(?:from|of|after)\b[^.!?\n]{0,60}\b${EARLIER}\b`, "i"),
  // "Use the final frames of Version 1 to establish the opening"
  /\b(?:final|last|ending|end) frames?\b[^.!?\n]{0,30}\b(?:of|from)\b[^.!?\n]{0,30}\b(?:clip|version|video|previous|v\d)/i,
  // "pick up where it left off", "start where version 1 ends"
  /\b(?:pick(?:s|ing)? up|start(?:s|ing)?|begin(?:s|ning)?)\b[^.!?\n]{0,30}\bwhere\b[^.!?\n]{0,40}\b(?:ends?|ended|left off|stops?|stopped|finishe[sd])\b/i,
  // "now make the next clip"
  /\b(?:make|create|generate|do|film|shoot)\b[^.!?\n]{0,20}\bnext (?:clip|scene|shot|part)\b/i,
  // "continue this video"
  /\bcontinue (?:this|the|my|that) (?:clip|video|story|scene|ad|commercial)\b/i,
];

/** True when the request is for the next clip of a video: it starts where an earlier one ends. */
export function wantsContinuation(request: string | null | undefined): boolean {
  // "A thumbnail from the last frame of version 1" is a picture of it, not the next clip.
  if (typeInWords(request) === "image") return false;
  const words = withoutNegations(request);
  return CONTINUES.some((pattern) => pattern.test(words));
}

export type ContinueCandidate = { id: string; media_type: string; created_at: string; job_id?: string | null };

/**
 * The clips of a longer video, in the order made: one take of each generation (the best score, else the
 * newest), never a tool's copy of one (a join, an upscale).
 */
export function oneTakePerClip<V extends { id: string; media_type: string; created_at: string; job_id?: string | null; fidelity?: number | null }>(versions: readonly V[]): V[] {
  const takes = new Map<string, V>();
  for (const v of [...versions].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))) {
    if (v.media_type !== "video" || !v.job_id) continue;
    const best = takes.get(v.job_id);
    if (!best || (v.fidelity ?? -1) >= (best.fidelity ?? -1)) takes.set(v.job_id, v);
  }
  return [...takes.values()];
}

/**
 * The video the next clip starts from: the one the creator names ("Version 1" as numbered in the
 * studio, or "Clip 1" = the first video made), else the selected one, else the newest video.
 */
export function continueSource(
  request: string | null | undefined,
  versions: readonly ContinueCandidate[],
  selectedId: string | null,
): { id: string; number: number } | null {
  const ordered = [...versions].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  const numbered = ordered.map((v, i) => ({ ...v, number: i + 1 }));
  const videos = numbered.filter((v) => v.media_type === "video");
  if (!videos.length) return null;
  const pick = (v: (typeof numbered)[number] | undefined) => (v ? { id: v.id, number: v.number } : null);
  const words = withoutNegations(request);

  const version = words.match(/\b(?:version\s*#?\s*|v)(\d{1,3})\b/i);
  if (version) {
    const named = videos.find((v) => v.number === Number(version[1]));
    if (named) return pick(named);
  }
  // "Clip 2 … continues from the final frame of Clip 1": the clip it comes from, never the one being made.
  const clip = words.match(/\b(?:from|of|after)\b[^.!?\n]{0,40}\bclip\s*#?\s*(\d{1,2})\b/i);
  if (clip) {
    const named = oneTakePerClip(videos)[Number(clip[1]) - 1];
    // The take on the canvas, when it is one of that clip's.
    if (named) return pick(videos.find((v) => v.id === selectedId && v.job_id === named.job_id) ?? named);
  }
  return pick(videos.find((v) => v.id === selectedId) ?? videos[videos.length - 1]);
}

type Picture = { id: string; role: string; position: number; media: string };

/**
 * The references for a next clip: the earlier clip's last frame leads, the elements follow, and the
 * project's own clips are left out (they would be edited, not continued). A model takes `most` pictures:
 * over that, the last supporting ones go, never the first picture of a role.
 */
export function withLastFrame<R extends Picture>(refs: readonly R[], frame: R, most: number): R[] {
  const kept = refs.filter((r) => r.media !== "video").sort((a, b) => a.position - b.position);
  const seen = new Set<string>();
  const leads = new Set<string>();
  for (const r of kept) {
    if (r.media !== "image") continue;
    if (r.role !== "other" && !seen.has(r.role)) leads.add(r.id);
    seen.add(r.role);
  }
  let over = kept.filter((r) => r.media === "image").length + 1 - most;
  const dropped = new Set<string>();
  for (const r of [...kept].reverse()) {
    if (over <= 0) break;
    if (r.media !== "image" || leads.has(r.id)) continue;
    dropped.add(r.id);
    over -= 1;
  }
  return [frame, ...kept.filter((r) => !dropped.has(r.id))];
}
