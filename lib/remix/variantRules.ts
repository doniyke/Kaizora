// Aspect-ratio variants of a finished result. These are centre crops of the
// existing file (free, no AI) — never presented as a new generation. Pure.

export const VARIANT_RATIOS = ["16:9", "9:16", "1:1", "4:5"] as const;
export type VariantRatio = (typeof VARIANT_RATIOS)[number];

export function isVariantRatio(value: unknown): value is VariantRatio {
  return typeof value === "string" && (VARIANT_RATIOS as readonly string[]).includes(value);
}

/** "9:16" ↔ "9x16" (safe in a file name). */
export const ratioSlug = (ratio: VariantRatio) => ratio.replace(":", "x");
export function ratioFromSlug(slug: string): VariantRatio | null {
  const ratio = slug.replace("x", ":");
  return isVariantRatio(ratio) ? ratio : null;
}

export type CropRect = { left: number; top: number; width: number; height: number };

/**
 * The largest centred rectangle of `ratio` inside width × height. Sizes are
 * even (video encoders need it). Null when the source already has that shape.
 */
export function centerCrop(width: number, height: number, ratio: VariantRatio): CropRect | null {
  if (!(width > 1 && height > 1)) throw new Error("Invalid source size");
  const [rw, rh] = ratio.split(":").map(Number);
  const target = rw / rh;
  if (Math.abs(width / height - target) < 0.01) return null;

  const even = (n: number) => Math.max(2, Math.floor(n / 2) * 2);
  const cropW = even(width / height > target ? height * target : width);
  const cropH = even(width / height > target ? height : width / target);
  return {
    left: Math.floor((width - cropW) / 2),
    top: Math.floor((height - cropH) / 2),
    width: cropW,
    height: cropH,
  };
}

/** Variants live next to their version: `<owner>/variants/<versionId>/<9x16>.<ext>`. */
export function variantFolder(ownerId: string, versionId: string): string {
  return `${ownerId}/variants/${versionId}`;
}

export function variantPath(ownerId: string, versionId: string, ratio: VariantRatio, ext: string): string {
  return `${variantFolder(ownerId, versionId)}/${ratioSlug(ratio)}.${ext}`;
}

/**
 * Stills extracted from a video result (not generated): a poster and the
 * three frames the AI visual check looked at.
 */
export const POSTER_FRACTION = 0.5;
export const STILL_FILES = ["thumbnail.jpg", "poster.jpg", "keyframe-15.png", "keyframe-50.png", "keyframe-85.png"] as const;
/** Thumbnails are this wide (JPEG), for listings and social previews (§38). */
export const THUMBNAIL_WIDTH = 480;
export type StillFile = (typeof STILL_FILES)[number];

export function keyframeFile(fraction: number): StillFile {
  const name = `keyframe-${Math.round(fraction * 100)}.png`;
  if (!(STILL_FILES as readonly string[]).includes(name)) throw new Error("Unknown keyframe");
  return name as StillFile;
}

export function stillPath(ownerId: string, versionId: string, file: StillFile): string {
  return `${variantFolder(ownerId, versionId)}/${file}`;
}

/** FFmpeg arguments for a video crop. Only integers go into the filter. */
export function videoCropArgs(input: string, output: string, rect: CropRect): string[] {
  const n = [rect.width, rect.height, rect.left, rect.top];
  if (!n.every((v) => Number.isInteger(v) && v >= 0)) throw new Error("Invalid crop");
  return [
    "-y", "-hide_banner", "-loglevel", "error",
    "-i", input,
    "-vf", `crop=${n.join(":")}`,
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p",
    "-c:a", "copy",
    "-movflags", "+faststart",
    output,
  ];
}
