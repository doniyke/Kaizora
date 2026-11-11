// Face-match slot. A face-embedding provider (e.g. a hosted InsightFace/ArcFace
// model) must be chosen and approved before it is wired in here; until then
// no matcher is configured and face elements are checked visually only, with
// the face-match result reported as "not configured" — never guessed.

export type FaceMatcher = (input: {
  referenceImage: Buffer;
  generatedImage: Buffer;
}) => Promise<{ score: number; threshold: number }>;

export function getFaceMatcher(): FaceMatcher | null {
  return null;
}
