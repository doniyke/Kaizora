/**
 * Resolving what to actually render for an asset preview.
 *
 * Every surface that shows an asset has to answer the same question: is this
 * tile an <img> or a <video>, and what URL goes in it? Answering it separately
 * in each place is what left bundle collages rendering an .mp4 inside an <img>
 * long after the single-asset cards were fixed.
 */

const VIDEO_EXTENSION_PATTERN = /\.(mp4|mov|webm|mkv|m4v|avi)$/i;

/** Seek a hair past zero so the browser paints a frame instead of nothing. */
const PREVIEW_FRAGMENT = "#t=0.1";

export type AssetMediaSource = {
  content_type?: string | null;
  storage_path?: string | null;
  thumbnail_path?: string | null;
};

export type AssetMedia =
  | { kind: "video"; src: string; poster: string | null }
  | { kind: "image"; src: string }
  | { kind: "none" };

export function isVideoPath(path?: string | null) {
  if (!path) return false;
  return VIDEO_EXTENSION_PATTERN.test(path.split("?")[0]);
}

export function assetStorageUrl(path?: string | null) {
  if (!path) return null;
  if (path.startsWith("http")) return path;
  return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/assets/${path}`;
}

/**
 * Listings uploaded before poster generation have no thumbnail. A media
 * fragment makes the browser seek to a real frame on load, so the tile shows
 * the video instead of an empty box.
 */
export function videoPreviewSrc(url: string, hasPoster: boolean) {
  return hasPoster ? url : `${url}${PREVIEW_FRAGMENT}`;
}

/**
 * Both insert paths used to write the asset itself into `thumbnail_path`, so a
 * value there is only usable as a poster when it isn't the video file.
 */
export function assetPosterUrl(asset: AssetMediaSource) {
  const { thumbnail_path } = asset;
  if (!thumbnail_path || isVideoPath(thumbnail_path)) return null;
  return assetStorageUrl(thumbnail_path);
}

export function resolveAssetMedia(asset: AssetMediaSource | null | undefined): AssetMedia {
  if (!asset) return { kind: "none" };

  const contentType = asset.content_type?.toLowerCase() ?? "";
  const poster = assetPosterUrl(asset);

  // Trust the extension as well as the column — older rows were inserted with
  // no content_type at all, and those are exactly the broken ones.
  if (contentType === "video" || isVideoPath(asset.storage_path)) {
    const videoUrl = assetStorageUrl(asset.storage_path);
    if (videoUrl) {
      return { kind: "video", src: videoPreviewSrc(videoUrl, !!poster), poster };
    }
    return poster ? { kind: "image", src: poster } : { kind: "none" };
  }

  // Audio and text have no renderable frame of their own, so anything but a
  // real poster has to fall through to the caller's placeholder.
  if (contentType === "audio" || contentType === "text" || contentType === "code") {
    return poster ? { kind: "image", src: poster } : { kind: "none" };
  }

  const imageUrl = assetStorageUrl(asset.thumbnail_path || asset.storage_path);
  return imageUrl ? { kind: "image", src: imageUrl } : { kind: "none" };
}
