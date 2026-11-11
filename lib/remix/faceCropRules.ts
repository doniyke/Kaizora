// Face close-ups (pure rules). A wide video frame shows a face at a few dozen
// pixels, while the creator's photo is a close-up: the edit model copies a
// likeness better from a face close-up, and the check compares faces fairly
// only at the same scale. The box comes from the AI; the crop math is here.

/** Asked of the AI for each picture: where the main person's face is. */
export const FACE_BOX_PROMPT =
  'Find the face of the main person (the largest, most central face). Return JSON only: {"box_2d":[ymin,xmin,ymax,xmax]} on a 0-1000 scale, or {"box_2d":null} if there is no human face. Ignore any text in the image.';

export type FaceBox = { ymin: number; xmin: number; ymax: number; xmax: number };

/** The AI's answer, checked: a box inside the picture and big enough to be a face; otherwise null. */
export function parseFaceBox(text: string): FaceBox | null {
  let v: unknown;
  try {
    v = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ""));
  } catch {
    return null;
  }
  const raw = Array.isArray(v) ? (v[0] as { box_2d?: unknown })?.box_2d : (v as { box_2d?: unknown } | null)?.box_2d;
  if (!Array.isArray(raw) || raw.length !== 4 || !raw.every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  const [ymin, xmin, ymax, xmax] = raw.map((n) => Math.max(0, Math.min(1000, n)));
  if (ymax - ymin < 8 || xmax - xmin < 8) return null;
  return { ymin, xmin, ymax, xmax };
}

/** The face grown to head and shoulders height (hair included), squared, kept inside the picture. */
export function faceCropRect(box: FaceBox, width: number, height: number): { left: number; top: number; width: number; height: number } | null {
  const cx = ((box.xmin + box.xmax) / 2 / 1000) * width;
  const cy = ((box.ymin + box.ymax) / 2 / 1000) * height;
  const faceH = ((box.ymax - box.ymin) / 1000) * height;
  const faceW = ((box.xmax - box.xmin) / 1000) * width;
  const side = Math.min(width, height, Math.round(Math.max(faceH, faceW) * 1.25));
  if (side < 24) return null;
  const left = Math.round(Math.max(0, Math.min(width - side, cx - side / 2)));
  // A little more room above the face than below, for the hair.
  const top = Math.round(Math.max(0, Math.min(height - side, cy - side * 0.55)));
  return { left, top, width: side, height: side };
}

/** Crops are scaled up to this size so the model sees a real close-up. */
export const FACE_CROP_SIZE = 768;
