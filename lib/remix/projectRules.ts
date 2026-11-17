// Pure rules for remix projects and references, kept free of server imports
// so they can be unit-tested. Database work lives in ./projects.ts.

/** The multi-reference image model accepts at most 14 references. */
export const MAX_REFERENCES_PER_PROJECT = 14;

/** Image, video and audio references are supported. */
export const SUPPORTED_REFERENCE_MEDIA = ["image", "video", "audio"] as const;

/** Audio reference limits (inline analysis limit and a sane track length). */
export const AUDIO_REFERENCE_MAX_BYTES = 20 * 1024 * 1024;
export const AUDIO_REFERENCE_MAX_SECONDS = 300;

/**
 * Encoders add a few milliseconds of padding (a 5:00 MP3 measures ~300.03s),
 * so length limits allow this much slack before refusing a file.
 */
export const LENGTH_TOLERANCE_SECONDS = 0.5;

export const VOICE_CONSENT_VALUES = ["self", "written_consent"] as const;
export type VoiceConsent = (typeof VOICE_CONSENT_VALUES)[number];
export function isVoiceConsent(value: unknown): value is VoiceConsent {
  return typeof value === "string" && (VOICE_CONSENT_VALUES as readonly string[]).includes(value);
}

/** Why an audio file can't be a reference, or null when it can. */
export function audioReferenceProblem(sizeBytes: number, seconds: number | null): string | null {
  if (sizeBytes > AUDIO_REFERENCE_MAX_BYTES) return "Audio references must be 20MB or smaller.";
  if (seconds === null) return "The audio length could not be read.";
  if (seconds > AUDIO_REFERENCE_MAX_SECONDS + LENGTH_TOLERANCE_SECONDS) return "Audio references must be 5 minutes or shorter.";
  return null;
}

/** Video reference limits (the video model: <50MB in total, 2–15s in total). */
export const VIDEO_REFERENCE_MAX_BYTES = 50 * 1024 * 1024;
/** Seedance 2.5 accepts reference clips up to about 30 s (clips over 15 s run on 2.5 only). */
export const VIDEO_REFERENCE_MAX_SECONDS = 30;

/** Why a video can't be a reference, or null when it can. */
export function videoReferenceProblem(sizeBytes: number, seconds: number | null): string | null {
  if (sizeBytes > VIDEO_REFERENCE_MAX_BYTES) return "Video references must be 50MB or smaller.";
  if (seconds === null) return "The video length could not be read.";
  if (seconds > VIDEO_REFERENCE_MAX_SECONDS + LENGTH_TOLERANCE_SECONDS) return `Video references must be ${VIDEO_REFERENCE_MAX_SECONDS} seconds or shorter.`;
  return null;
}

export const REFERENCE_ROLES = [
  "character",
  "product",
  "clothing",
  "environment",
  "style",
  "motion",
  "music",
  "voice",
  "other",
] as const;
export type ReferenceRole = (typeof REFERENCE_ROLES)[number];

export type ReferenceMedia = "image" | "video" | "audio";

export function isReferenceRole(value: unknown): value is ReferenceRole {
  return typeof value === "string" && (REFERENCE_ROLES as readonly string[]).includes(value);
}

/**
 * The role an image reference takes from its analysis: only one nobody gave a
 * role ("other") changes, so a role set by the creator, an agent, the cast or
 * the Decision Layer is never overwritten. Pure.
 */
export function autoRole(current: string, bestUse: string | undefined): string | undefined {
  if (current !== "other" || !bestUse || bestUse === "other") return undefined;
  return (ROLES_FOR_MEDIA.image as readonly string[]).includes(bestUse) ? bestUse : undefined;
}

/** Which roles make sense for each kind of media (sound roles only for audio, motion only for video). */
export const ROLES_FOR_MEDIA: Record<ReferenceMedia, readonly ReferenceRole[]> = {
  image: ["character", "product", "clothing", "environment", "style", "other"],
  video: ["motion", "character", "product", "clothing", "environment", "style", "other"],
  audio: ["music", "voice", "other"],
};

export function roleFitsMedia(role: string, media: string | null | undefined): boolean {
  const allowed = ROLES_FOR_MEDIA[media as ReferenceMedia];
  return !!allowed && (allowed as readonly string[]).includes(role);
}

/** A media type from a file name, for a file whose browser type is empty or generic ("application/octet-stream"). */
const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", heic: "image/heic", avif: "image/avif",
  mp4: "video/mp4", mov: "video/quicktime", m4v: "video/x-m4v", webm: "video/webm",
  mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", aac: "audio/aac", ogg: "audio/ogg", flac: "audio/flac",
};
export function mimeFromFileName(name: string | null | undefined): string | null {
  const ext = (name ?? "").split(".").pop()?.toLowerCase() ?? "";
  return MIME_BY_EXTENSION[ext] ?? null;
}

/** The browser's type when it names image/video/audio; otherwise one from the file name; otherwise the browser's. */
export function fileMime(type: string | null | undefined, name: string | null | undefined): string {
  return mediaTypeFromMime(type) ? (type as string) : mimeFromFileName(name) ?? (type || "application/octet-stream");
}

/**
 * Where Decision Layer files can be handed over from: the studio's own upload bucket (since
 * 2026-11-17), or the older hand-made decision-layer-temp (hand-offs started before then).
 */
export const DECISION_LAYER_BUCKETS = ["remix-references", "decision-layer-temp"] as const;
export type DecisionLayerBucket = (typeof DECISION_LAYER_BUCKETS)[number];

/** image/video/audio from a mime type, or null for anything else. */
export function mediaTypeFromMime(mime: string | null | undefined): ReferenceMedia | null {
  const m = (mime || "").toLowerCase();
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("audio/")) return "audio";
  return null;
}

/** Whether this media type can be used as a reference yet. */
export function isSupportedReferenceMedia(media: ReferenceMedia | null): media is ReferenceMedia {
  return media !== null && (SUPPORTED_REFERENCE_MEDIA as readonly string[]).includes(media);
}

export type PathCheck = { ok: true; path: string } | { ok: false; reason: string };

/**
 * A storage path the user may reference from a per-user bucket: it must sit
 * in their own `<userId>/` folder, with no traversal or odd characters.
 */
export function checkOwnStoragePath(path: unknown, userId: string): PathCheck {
  if (typeof path !== "string" || path.length === 0 || path.length > 512) {
    return { ok: false, reason: "Invalid file path." };
  }
  if (!path.startsWith(`${userId}/`)) {
    return { ok: false, reason: "That file belongs to another user." };
  }
  const parts = path.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) {
    return { ok: false, reason: "Invalid file path." };
  }
  if (!/^[A-Za-z0-9._\-/]+$/.test(path)) {
    return { ok: false, reason: "Invalid file path." };
  }
  return { ok: true, path };
}

/** Trims free text from a hand-off or request to a safe length, or null. */
export function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

/** A price the Decision Layer suggested for listing the result (USD). Never a credit charge. */
export type DecisionLayerPricing = { suggested_price: number | null; honest_low: number | null };

const cleanPrice = (value: unknown): number | null => {
  const n = typeof value === "string" ? Number(value.replace(/[^0-9.]/g, "")) : value;
  return typeof n === "number" && Number.isFinite(n) && n > 0 && n <= 100_000 ? Math.round(n * 100) / 100 : null;
};

/**
 * The hand-off's pricing context (§2C: preserve it, don't change its meaning):
 * `suggestedPrice` and `evaluation.honestPricing.low`, as numbers, or null
 * when the session carries neither.
 */
export function cleanDecisionLayerPricing(suggestedPrice: unknown, evaluation: unknown): DecisionLayerPricing | null {
  const low = (evaluation as { honestPricing?: { low?: unknown } } | null)?.honestPricing?.low;
  const pricing = { suggested_price: cleanPrice(suggestedPrice), honest_low: cleanPrice(low) };
  return pricing.suggested_price === null && pricing.honest_low === null ? null : pricing;
}

/**
 * Picks the Decision Layer uploads the studio can use now: the user's own
 * images, videos and sounds, up to the reference limit. Everything else is reported
 * back so the creator knows what was skipped and why.
 */
export function selectDecisionLayerReferences(
  uploads: unknown,
  userId: string,
): {
  accepted: Array<{ path: string; name: string | null; media: ReferenceMedia; bucket: DecisionLayerBucket }>;
  skipped: Array<{ name: string | null; reason: string }>;
} {
  const accepted: Array<{ path: string; name: string | null; media: ReferenceMedia; bucket: DecisionLayerBucket }> = [];
  const skipped: Array<{ name: string | null; reason: string }> = [];
  const list = Array.isArray(uploads) ? uploads : [];

  for (const raw of list) {
    const item = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const name = cleanText(item.name, 200);
    const pathCheck = checkOwnStoragePath(item.storagePath, userId);
    if (!pathCheck.ok) {
      skipped.push({ name, reason: pathCheck.reason });
      continue;
    }
    const bucket = (DECISION_LAYER_BUCKETS as readonly unknown[]).includes(item.bucket) ? (item.bucket as DecisionLayerBucket) : "decision-layer-temp";
    const media = mediaTypeFromMime(fileMime(typeof item.content_type === "string" ? item.content_type : null, name));
    if (!isSupportedReferenceMedia(media)) {
      skipped.push({ name, reason: "Only image, video and audio references are supported." });
      continue;
    }
    if (accepted.length >= MAX_REFERENCES_PER_PROJECT) {
      skipped.push({ name, reason: `A project can have at most ${MAX_REFERENCES_PER_PROJECT} references.` });
      continue;
    }
    accepted.push({ path: pathCheck.path, name, media, bucket });
  }

  return { accepted, skipped };
}
