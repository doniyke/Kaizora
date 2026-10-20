// Phase 3 audit rules: given what probing found, which problems does an asset
// have, how bad are they, and which can the agent fix on its own.
//
// The rule of thumb for "fixable": a repair may change how a file is packaged
// (codec, container, metadata, thumbnail), never what it contains. A truncated
// or corrupt file is flagged for the agency to replace — re-encoding it would
// only produce a clean-looking copy of a broken asset.
//
// Pure — the node:test suite loads this file directly.

import type { LibraryModality } from "./media.ts";

export type AuditIssueType =
  | "unreadable"
  | "corrupt"
  | "truncated"
  | "bad_codec"
  | "not_streamable"
  | "missing_metadata"
  | "missing_thumbnail"
  | "duplicate"
  // Delivery-format checks (deliveryFormat.ts): advisory only.
  | "wrong_aspect"
  | "low_resolution"
  | "loudness";

/**
 * Issues about fit, not damage: the file is fine, it just may not be what
 * the client needs. They're reported, but never flag the file's health or
 * hold back a listing.
 */
export const ADVISORY_ISSUES: ReadonlySet<AuditIssueType> = new Set(["wrong_aspect", "low_resolution", "loudness"]);

export type AuditSeverity = "critical" | "moderate" | "minor";

export type RepairKind =
  | "reencode"
  | "remux_faststart"
  | "fill_metadata"
  | "regenerate_thumbnail"
  | "reclassify";

export interface AuditIssue {
  issue: AuditIssueType;
  severity: AuditSeverity;
  /** Null when the agent should not touch it — a person has to. */
  repair: RepairKind | null;
  detail: string;
}

export interface ProbeFacts {
  /** False when the bytes could not be fetched at all. */
  fetched: boolean;
  /** False when ffprobe/sharp could not parse the file. */
  parsed: boolean;
  error?: string | null;
  container?: string | null;
  videoCodec?: string | null;
  audioCodec?: string | null;
  pixelFormat?: string | null;
  width?: number | null;
  height?: number | null;
  durationSeconds?: number | null;
  hasVideoStream?: boolean;
  hasAudioStream?: boolean;
  /** Decoding the last few seconds succeeded (video/audio). */
  tailDecodes?: boolean | null;
  /** The file ends with its format's end marker (JPEG EOI, PNG IEND). */
  endMarkerPresent?: boolean | null;
  /** MP4/MOV with the moov atom ahead of the media data. */
  faststart?: boolean | null;
}

export interface AuditedAssetState {
  modality: LibraryModality;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  thumbnail_path: string | null;
  classified_at: string | null;
  duplicate_of: string | null;
}

// What browsers and the marketplace player handle without a transcode.
const WEB_VIDEO_CODECS = new Set(["h264", "hevc", "vp8", "vp9", "av1"]);
const WEB_AUDIO_CODECS = new Set([
  "aac",
  "mp3",
  "opus",
  "vorbis",
  "flac",
  "pcm_s16le",
  "pcm_s24le",
  "pcm_f32le",
  "alac",
]);
// 10-bit and 4:2:2 H.264 decode in editing tools but not in most browsers.
const WEB_H264_PIXEL_FORMATS = new Set(["yuv420p", "yuvj420p"]);

export function evaluateAudit(
  asset: AuditedAssetState,
  facts: ProbeFacts,
  options: { nearDuplicateOf?: string | null } = {},
): AuditIssue[] {
  const issues: AuditIssue[] = [];

  if (!facts.fetched) {
    return [
      {
        issue: "unreadable",
        severity: "critical",
        repair: null,
        detail: facts.error || "The stored file could not be read back.",
      },
    ];
  }

  const isAv = asset.modality === "video" || asset.modality === "audio";

  if (!facts.parsed && (isAv || asset.modality === "image")) {
    return [
      {
        issue: "corrupt",
        severity: "critical",
        repair: null,
        detail: facts.error || "The file could not be decoded. Re-upload the original.",
      },
    ];
  }

  if (isAv && facts.tailDecodes === false) {
    issues.push({
      issue: "truncated",
      severity: "critical",
      repair: null,
      detail: "The end of the file does not decode — it was probably cut off during export or transfer.",
    });
  }

  if (asset.modality === "image" && facts.endMarkerPresent === false) {
    issues.push({
      issue: "truncated",
      severity: "critical",
      repair: null,
      detail: "The image is missing its end marker — part of the file is missing.",
    });
  }

  if (asset.modality === "video") {
    if (!facts.hasVideoStream) {
      issues.push({
        issue: "corrupt",
        severity: "critical",
        repair: null,
        detail: "No video stream found in the file.",
      });
    } else {
      const codec = (facts.videoCodec ?? "").toLowerCase();
      const pixelFormat = (facts.pixelFormat ?? "").toLowerCase();
      const badVideoCodec = codec !== "" && !WEB_VIDEO_CODECS.has(codec);
      const badPixelFormat =
        codec === "h264" && pixelFormat !== "" && !WEB_H264_PIXEL_FORMATS.has(pixelFormat);
      const badAudioCodec =
        facts.hasAudioStream === true &&
        (facts.audioCodec ?? "") !== "" &&
        !WEB_AUDIO_CODECS.has((facts.audioCodec ?? "").toLowerCase());

      if (badVideoCodec || badPixelFormat || badAudioCodec) {
        const parts = [
          badVideoCodec ? `video codec ${codec}` : null,
          badPixelFormat ? `pixel format ${pixelFormat}` : null,
          badAudioCodec ? `audio codec ${facts.audioCodec}` : null,
        ].filter(Boolean);
        issues.push({
          issue: "bad_codec",
          severity: "moderate",
          repair: facts.tailDecodes === false ? null : "reencode",
          detail: `Won't play in browsers (${parts.join(", ")}). Re-encode to H.264/AAC MP4.`,
        });
      } else if (facts.faststart === false) {
        issues.push({
          issue: "not_streamable",
          severity: "minor",
          repair: "remux_faststart",
          detail: "Playback can't start until the whole file downloads. Re-mux with the index at the front.",
        });
      }
    }
  }

  if (asset.modality === "audio") {
    const codec = (facts.audioCodec ?? "").toLowerCase();
    if (!facts.hasAudioStream) {
      issues.push({
        issue: "corrupt",
        severity: "critical",
        repair: null,
        detail: "No audio stream found in the file.",
      });
    } else if (codec !== "" && !WEB_AUDIO_CODECS.has(codec)) {
      issues.push({
        issue: "bad_codec",
        severity: "moderate",
        repair: facts.tailDecodes === false ? null : "reencode",
        detail: `Won't play in browsers (audio codec ${codec}). Re-encode to AAC.`,
      });
    }
  }

  const metadataGaps: string[] = [];
  if ((asset.modality === "image" || asset.modality === "video") &&
      (asset.width == null || asset.height == null) &&
      facts.width && facts.height) {
    metadataGaps.push("dimensions");
  }
  if (isAv && asset.duration_seconds == null && facts.durationSeconds) {
    metadataGaps.push("duration");
  }
  if (metadataGaps.length > 0) {
    issues.push({
      issue: "missing_metadata",
      severity: "minor",
      repair: "fill_metadata",
      detail: `Missing ${metadataGaps.join(" and ")}.`,
    });
  }

  if (!asset.classified_at) {
    issues.push({
      issue: "missing_metadata",
      severity: "minor",
      repair: "reclassify",
      detail: "No title, tags or rights check yet.",
    });
  }

  const needsThumbnail = asset.modality === "image" || asset.modality === "video";
  const canMakeThumbnail = facts.parsed && !issues.some((i) => i.severity === "critical");
  if (needsThumbnail && !asset.thumbnail_path && canMakeThumbnail) {
    issues.push({
      issue: "missing_thumbnail",
      severity: "minor",
      repair: "regenerate_thumbnail",
      detail: "No preview image.",
    });
  }

  const duplicateOf = options.nearDuplicateOf ?? asset.duplicate_of;
  if (duplicateOf) {
    issues.push({
      issue: "duplicate",
      severity: "minor",
      repair: null,
      detail: "Looks the same as another asset in the library. Keep one, or acknowledge if both are intended.",
    });
  }

  return issues;
}

export type AssetHealth = "ok" | "repaired" | "flagged";

/** Health after repairs were attempted: any issue left unrepaired flags the asset (advisory ones aside). */
export function healthAfterRepairs(
  issues: AuditIssue[],
  repaired: Set<AuditIssue>,
): AssetHealth {
  if (issues.some((issue) => !repaired.has(issue) && !ADVISORY_ISSUES.has(issue.issue))) return "flagged";
  if (repaired.size > 0) return "repaired";
  return "ok";
}

/**
 * 64-bit difference hashes (hex) within this many bits of each other are
 * treated as the same picture: resized, recompressed, or re-exported.
 */
export const NEAR_DUPLICATE_MAX_DISTANCE = 4;

export function hammingDistanceHex(a: string, b: string): number {
  if (a.length !== b.length) return Number.POSITIVE_INFINITY;
  let distance = 0;
  for (let i = 0; i < a.length; i += 1) {
    let xor = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (xor) {
      distance += xor & 1;
      xor >>= 1;
    }
  }
  return distance;
}

/**
 * Difference hash from a 9×8 greyscale thumbnail (72 bytes, row-major):
 * each bit says whether a pixel is brighter than its right-hand neighbor.
 */
export function differenceHash(pixels: Uint8Array | number[]): string {
  if (pixels.length !== 72) {
    throw new Error(`differenceHash expects 72 greyscale pixels, got ${pixels.length}`);
  }
  let hex = "";
  let nibble = 0;
  let bits = 0;
  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 8; col += 1) {
      const left = pixels[row * 9 + col];
      const right = pixels[row * 9 + col + 1];
      nibble = (nibble << 1) | (left > right ? 1 : 0);
      bits += 1;
      if (bits === 4) {
        hex += nibble.toString(16);
        nibble = 0;
        bits = 0;
      }
    }
  }
  return hex;
}
