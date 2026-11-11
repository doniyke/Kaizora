// Pure remix-rights decisions, kept free of server imports so they can be
// unit-tested. Database lookups live in ./rights.ts.

import { getLicenseRule, normalizeLicenseSlug, type LicenseSlug } from "../licenses.ts";

const LICENSE_RANK: Record<LicenseSlug, number> = {
  personal: 0,
  commercial: 1,
  "royalty-free": 2,
};

/** The most permissive license among those a buyer holds, or null. */
export function strongestLicense(
  slugs: Array<string | null | undefined>,
): LicenseSlug | null {
  let held: LicenseSlug | null = null;
  for (const raw of slugs) {
    const slug = normalizeLicenseSlug(raw);
    if (slug && (held === null || LICENSE_RANK[slug] > LICENSE_RANK[held])) {
      held = slug;
    }
  }
  return held;
}

export type RemixRights = {
  isOwner: boolean;
  heldLicense: LicenseSlug | null;
  canRemix: boolean;
  canTransform: boolean;
  canAIRegenerate: boolean;
  canMakeVideo: boolean;
};

/** Owners can always remix; buyers only with a license that allows it. */
export function remixRightsFor(
  isOwner: boolean,
  heldLicense: LicenseSlug | null,
  contentType: string | null | undefined,
): RemixRights {
  const canRemix = isOwner || !!getLicenseRule(heldLicense)?.canRemix;
  return {
    isOwner,
    heldLicense: isOwner ? null : heldLicense,
    canRemix,
    canTransform: canRemix,
    canAIRegenerate: canRemix,
    canMakeVideo: canRemix && contentType === "image",
  };
}

export type RemixLineage = {
  originCreatorId: string;
  originLicense: string | null;
};

/**
 * Lineage tags for a new remix (same rules the review page used client-side):
 *  - own asset            → inherit the asset's own tags
 *  - Commercial buyer     → origin stays the original creator, locked to Commercial
 *  - Royalty-Free buyer   → the remixer becomes the origin, not locked
 *  - Decision Layer input → the remixer is the origin
 * The database trigger re-derives these for Commercial parents as well.
 */
export function remixLineageFor(params: {
  userId: string;
  source: null | {
    ownerId: string;
    originCreatorId: string | null;
    originLicense: string | null;
  };
  isOwner: boolean;
  heldLicense: LicenseSlug | null;
}): RemixLineage {
  const { userId, source, isOwner, heldLicense } = params;
  if (!source) return { originCreatorId: userId, originLicense: null };
  if (isOwner) {
    return {
      originCreatorId: source.originCreatorId || userId,
      originLicense: source.originLicense || null,
    };
  }
  if (heldLicense === "commercial") {
    return {
      originCreatorId: source.originCreatorId || source.ownerId,
      originLicense: "commercial",
    };
  }
  return { originCreatorId: userId, originLicense: null };
}

export type RemixMediaKind = "image" | "video" | "audio";

/** The media kind of a generated output (mirrors the review page's detection). */
export function remixOutputKind(
  outputUrl: string,
  sourceContentType: string | null | undefined,
  aiMode?: string | null,
): RemixMediaKind {
  if (aiMode === "video" || aiMode === "vid2vid") return "video";
  if (aiMode === "audio" || aiMode === "aud2aud") return "audio";

  if (outputUrl.startsWith("data:")) {
    const mime = outputUrl.slice(5, outputUrl.indexOf(";")).toLowerCase();
    if (mime.startsWith("video/")) return "video";
    if (mime.startsWith("audio/")) return "audio";
    if (mime.startsWith("image/")) return "image";
  }

  const u = outputUrl.toLowerCase();
  if (u.includes(".mp4") || u.includes("video")) return "video";
  if (u.includes(".mp3") || u.includes(".wav") || u.includes("audio")) return "audio";
  if (sourceContentType === "video" || sourceContentType === "audio") {
    return sourceContentType;
  }
  return "image";
}

/**
 * Hosts our generation providers serve results from. Unverified against
 * provider docs: if a save fails with "unsupported output host", confirm the
 * provider's current delivery host before adding it here.
 */
const PROVIDER_OUTPUT_HOST_SUFFIXES = ["fal.media", "replicate.delivery"];

/**
 * Whether a generated output may be fetched by the server for saving.
 * Allowed: data: URIs, provider delivery hosts over https, and the user's own
 * temp files in our storage. Anything else could point the server at
 * internal or third-party addresses.
 */
export function checkRemixOutput(params: {
  outputUrl: string;
  userId: string;
  supabaseUrl: string;
}): RemixSourceCheck {
  const { outputUrl, userId, supabaseUrl } = params;

  if (outputUrl.startsWith("data:")) {
    return /^data:(image|video|audio)\/[a-z0-9.+-]+;base64,/i.test(outputUrl)
      ? { ok: true }
      : { ok: false, reason: "Output must be an image, video or audio file." };
  }

  let url: URL;
  try {
    url = new URL(outputUrl);
  } catch {
    return { ok: false, reason: "Output is not a valid URL." };
  }

  if (url.protocol === "https:") {
    const host = url.hostname.toLowerCase();
    if (PROVIDER_OUTPUT_HOST_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`))) {
      return { ok: true };
    }
  }

  // Our own storage: only the user's temp files (processed audio lands there).
  const own = checkRemixSource({ sourceUrl: outputUrl, userId, supabaseUrl, sourceAssetPaths: [] });
  return own.ok ? own : { ok: false, reason: "Unsupported output host." };
}

/** Temp buckets where each user's files live under a `<userId>/` folder. */
const USER_TEMP_BUCKETS = new Set(["decision-layer-temp", "audio-temp", "remix-outputs"]);

export type RemixSourceCheck = { ok: true } | { ok: false; reason: string };

/**
 * Whether `sourceUrl` may be used as the input of a remix by `userId`.
 *
 * Allowed:
 *  - a data: URI (a file the user picked in the browser),
 *  - this project's Storage file for the source asset itself (`assets` bucket),
 *  - the user's own files in a temp bucket (`<bucket>/<userId>/...`).
 * Everything else — other users' files, other buckets, other hosts — is refused,
 * so a request cannot pair an asset it has rights to with someone else's file.
 */
export function checkRemixSource(params: {
  sourceUrl: string;
  userId: string;
  supabaseUrl: string;
  sourceAssetPaths: Array<string | null | undefined>;
}): RemixSourceCheck {
  const { sourceUrl, userId, supabaseUrl, sourceAssetPaths } = params;

  if (sourceUrl.startsWith("data:")) return { ok: true };

  let url: URL;
  let storageOrigin: string;
  try {
    url = new URL(sourceUrl);
    storageOrigin = new URL(supabaseUrl).origin;
  } catch {
    return { ok: false, reason: "Source is not a valid URL." };
  }

  if (url.origin !== storageOrigin) {
    return { ok: false, reason: "Source must be a Kaizora storage file." };
  }

  const match = /^\/storage\/v1\/object\/(?:public|sign)\/([^/]+)\/(.+)$/.exec(url.pathname);
  if (!match) {
    return { ok: false, reason: "Source must be a Kaizora storage file." };
  }

  const bucket = match[1];
  let objectPath: string;
  try {
    objectPath = decodeURIComponent(match[2]);
  } catch {
    return { ok: false, reason: "Source path is malformed." };
  }
  if (objectPath.split("/").some((part) => part === ".." || part === ".")) {
    return { ok: false, reason: "Source path is malformed." };
  }

  if (bucket === "assets") {
    const allowed = sourceAssetPaths.filter((p): p is string => !!p);
    return allowed.includes(objectPath)
      ? { ok: true }
      : { ok: false, reason: "Source file does not belong to the asset being remixed." };
  }

  if (USER_TEMP_BUCKETS.has(bucket)) {
    return objectPath.startsWith(`${userId}/`)
      ? { ok: true }
      : { ok: false, reason: "Source file belongs to another user." };
  }

  return { ok: false, reason: "Source must be a Kaizora storage file." };
}

/** True when the URL is a signed link to this user's file in the remix-outputs bucket. */
export function isStoredRemixOutput(url: string, userId: string): boolean {
  try {
    const { pathname } = new URL(url);
    return pathname.startsWith(`/storage/v1/object/sign/remix-outputs/${userId}/`);
  } catch {
    return false;
  }
}
