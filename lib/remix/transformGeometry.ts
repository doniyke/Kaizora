// Output geometry for the Transform studio (rotate / flip / size), shared by
// the canvas renderer and its tests.

/** Largest side the rendered PNG may have. */
export const TRANSFORM_MAX_SIDE = 4096;

export type TransformSize = {
  /** Size the source image is drawn at. */
  drawWidth: number;
  drawHeight: number;
  /** Size of the output canvas (width/height swap on 90° and 270°). */
  canvasWidth: number;
  canvasHeight: number;
};

/** Normalises any rotation to 0, 90, 180 or 270. */
export function normalizeRotation(rotation: number): 0 | 90 | 180 | 270 {
  const quarter = Math.round(rotation / 90);
  return ((((quarter % 4) + 4) % 4) * 90) as 0 | 90 | 180 | 270;
}

/**
 * `scale` is a percentage of the original size (50–200). The result is
 * shrunk proportionally if its longest side would exceed `maxSide`.
 */
export function transformOutputSize(
  naturalWidth: number,
  naturalHeight: number,
  rotation: number,
  scale: number,
  maxSide: number = TRANSFORM_MAX_SIDE,
): TransformSize {
  const factor = Math.min(Math.max(scale, 1), 1000) / 100;
  let drawWidth = naturalWidth * factor;
  let drawHeight = naturalHeight * factor;

  const longest = Math.max(drawWidth, drawHeight);
  if (longest > maxSide) {
    const shrink = maxSide / longest;
    drawWidth *= shrink;
    drawHeight *= shrink;
  }

  drawWidth = Math.max(1, Math.round(drawWidth));
  drawHeight = Math.max(1, Math.round(drawHeight));

  const sideways = normalizeRotation(rotation) % 180 !== 0;
  return {
    drawWidth,
    drawHeight,
    canvasWidth: sideways ? drawHeight : drawWidth,
    canvasHeight: sideways ? drawWidth : drawHeight,
  };
}
