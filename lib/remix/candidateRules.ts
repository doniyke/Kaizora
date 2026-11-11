// Several versions per request, chosen by the app (no setting): images are made
// two at a time and the best is shown first; a video is made once (each one is
// costly) and improved by the automatic retries instead. The price shown before
// starting covers every version made. Pure.

export const IMAGE_CANDIDATES = 2;

/** How many versions one request (and each automatic retry) makes. */
export function candidateCount(output: { type: string }): number {
  return output.type === "image" ? IMAGE_CANDIDATES : 1;
}
