// Delivery formats: what shape, resolution and loudness a file is, what the
// people who named it meant it to be, and whether the two agree.
//
// Format tags ("motion", "9:16", "4k") let a team filter the library the way
// clients ask for work — Reels, YouTube, 4K stills. The format checks are
// advisory: a 16:9 video in a "Reels" folder isn't broken, it just isn't what
// the client needs, so these issues never flag a file's health or block
// listing.
//
// Pure — the node:test suite loads this file directly.

import type { AuditIssue } from "./auditRules.ts";
import type { LibraryModality } from "./media.ts";

export type AspectLabel = "9:16" | "16:9" | "1:1" | "4:5" | "4:3" | "3:4" | "2:3" | "3:2" | "21:9";
export type ResolutionClass = "4k" | "1080p" | "720p" | "sd";
export type MinResolution = "none" | "hd" | "4k";
export type LoudnessTarget = "social" | "broadcast" | "off";

export interface DeliverySpecs {
  minResolution: MinResolution;
  loudnessTarget: LoudnessTarget;
}

export interface LoudnessMeasurement {
  /** Integrated loudness, LUFS. */
  integrated: number;
  /** True peak, dBTP. */
  truePeak: number | null;
}

const ASPECTS: Array<[AspectLabel, number]> = [
  ["9:16", 9 / 16],
  ["16:9", 16 / 9],
  ["1:1", 1],
  ["4:5", 4 / 5],
  ["4:3", 4 / 3],
  ["3:4", 3 / 4],
  ["2:3", 2 / 3],
  ["3:2", 3 / 2],
  ["21:9", 21 / 9],
];
// 1080×1920, 1088×1920 and 720×1280 are all 9:16 in practice.
const ASPECT_TOLERANCE = 0.03;

/** The nearest common aspect ratio, or null for an unusual shape. */
export function aspectLabel(width: number | null, height: number | null): AspectLabel | null {
  if (!width || !height || width <= 0 || height <= 0) return null;
  const ratio = width / height;
  let best: [AspectLabel, number] | null = null;
  for (const [label, target] of ASPECTS) {
    const off = Math.abs(ratio - target) / target;
    if (off <= ASPECT_TOLERANCE && (!best || off < best[1])) best = [label, off];
  }
  return best ? best[0] : null;
}

/** By the long edge, so vertical 4K (2160×3840) and ultra-wide 4K both count. */
export function resolutionClass(width: number | null, height: number | null): ResolutionClass | null {
  if (!width || !height) return null;
  const longEdge = Math.max(width, height);
  if (longEdge >= 3840) return "4k";
  if (longEdge >= 1920) return "1080p";
  if (longEdge >= 1280) return "720p";
  return "sd";
}

/** How each format tag reads in the library. */
export const FORMAT_LABELS: Record<string, string> = {
  motion: "Motion",
  still: "Still",
  audio: "Audio",
  "9:16": "Vertical 9:16",
  "16:9": "Widescreen 16:9",
  "1:1": "Square 1:1",
  "4:5": "Portrait 4:5",
  "4:3": "4:3",
  "3:4": "3:4",
  "2:3": "2:3",
  "3:2": "3:2",
  "21:9": "Cinema 21:9",
  landscape: "Landscape",
  portrait: "Portrait",
  "4k": "4K",
  "1080p": "1080p",
  "720p": "720p",
  sd: "SD",
};

const RESOLUTION_RANK: Record<ResolutionClass, number> = { sd: 0, "720p": 1, "1080p": 2, "4k": 3 };

/** "motion" / "still" / "audio", the shape and the resolution — what the library filters on. */
export function formatTags(asset: {
  modality: LibraryModality;
  width: number | null;
  height: number | null;
}): string[] {
  if (asset.modality === "audio") return ["audio"];
  if (asset.modality !== "video" && asset.modality !== "image") return [];
  const tags = [asset.modality === "video" ? "motion" : "still"];
  const aspect = aspectLabel(asset.width, asset.height);
  if (aspect) tags.push(aspect);
  else if (asset.width && asset.height) tags.push(asset.width > asset.height ? "landscape" : "portrait");
  const resolution = resolutionClass(asset.width, asset.height);
  if (resolution) tags.push(resolution);
  return tags;
}

/** What the folder and file names say the file is for. */
export interface IntendedFormat {
  aspect: AspectLabel | null;
  needs4k: boolean;
  /** The words that said so, for the audit message. */
  aspectReason: string | null;
  resolutionReason: string | null;
}

// Placement words people put in folder and file names, matched as whole
// words: "story" doesn't match "storyboard", "reel" doesn't match "reeling".
// Ratios need an explicit separator ("9x16", "1:1") so "Shot_11" isn't square.
const NOT_ALNUM_BEFORE = "(?<![a-z0-9])";
const NOT_ALNUM_AFTER = "(?![a-z0-9])";
const ratio = (a: number, b: number, separators: string) =>
  `${NOT_ALNUM_BEFORE}${a}[${separators}]${b}${NOT_ALNUM_AFTER}`;
const ASPECT_WORDS: Array<[AspectLabel, RegExp, string]> = [
  ["9:16", new RegExp(`${ratio(9, 16, ":x×_-")}|\\b(reels?|stories|story|tiktoks?|shorts|vertical)\\b`, "i"), "vertical (9:16)"],
  ["16:9", new RegExp(`${ratio(16, 9, ":x×_-")}|\\b(youtube|landscape|horizontal|widescreen)\\b`, "i"), "widescreen (16:9)"],
  ["1:1", new RegExp(`${ratio(1, 1, ":x×")}|\\bsquare\\b`, "i"), "square (1:1)"],
  ["4:5", new RegExp(ratio(4, 5, ":x×"), "i"), "4:5"],
];
// Not a bare "2160": camera files are named IMG_2160.
const FOUR_K_WORDS = new RegExp(`${NOT_ALNUM_BEFORE}(4k|uhd|2160p)${NOT_ALNUM_AFTER}`, "i");

export function intendedFormat(folderPath: string, fileName: string): IntendedFormat {
  // "Summer_Reels" and "summer-reels" read as words too; ratios keep their
  // separators ("9_16"), which the ratio patterns accept.
  const raw = `${folderPath} ${fileName.replace(/\.[^.]+$/, "")}`;
  const text = `${raw} ${raw.replace(/[_.\/\\-]+/g, " ")}`;
  let aspect: AspectLabel | null = null;
  let aspectReason: string | null = null;
  for (const [label, pattern] of ASPECT_WORDS) {
    const match = pattern.exec(text);
    if (match) {
      // Two different placements in one path ("Reels vs YouTube cuts") say nothing reliable.
      if (aspect && aspect !== label) return { aspect: null, aspectReason: null, ...fourK(text) };
      aspect = label;
      aspectReason = `“${match[0]}”`;
    }
  }
  return { aspect, aspectReason, ...fourK(text) };
}

function fourK(text: string): Pick<IntendedFormat, "needs4k" | "resolutionReason"> {
  const match = FOUR_K_WORDS.exec(text);
  return { needs4k: Boolean(match), resolutionReason: match ? `“${match[0]}”` : null };
}

// Social platforms and streaming services normalize to about -14 LUFS; EBU
// R128 broadcast delivery is -23 LUFS. Social is judged more loosely because
// the platforms re-normalize anyway.
const LOUDNESS: Record<Exclude<LoudnessTarget, "off">, { target: number; tolerance: number; label: string }> = {
  social: { target: -14, tolerance: 3, label: "social and streaming platforms expect about -14 LUFS" },
  broadcast: { target: -23, tolerance: 1, label: "broadcast delivery (EBU R128) expects -23 LUFS" },
};
const MAX_TRUE_PEAK = -1;

/** Issues a file shows against what it's meant for. Never critical, never auto-repaired. */
export function evaluateDeliveryFormat(
  asset: {
    modality: LibraryModality;
    width: number | null;
    height: number | null;
    folderPath: string;
    fileName: string;
    loudness: LoudnessMeasurement | null;
  },
  specs: DeliverySpecs,
): AuditIssue[] {
  const issues: AuditIssue[] = [];
  const visual = asset.modality === "video" || asset.modality === "image";

  if (visual && asset.width && asset.height) {
    const intent = intendedFormat(asset.folderPath, asset.fileName);
    const actual = aspectLabel(asset.width, asset.height);
    if (intent.aspect && actual !== intent.aspect) {
      issues.push({
        issue: "wrong_aspect",
        severity: "minor",
        repair: null,
        detail: `Named ${intent.aspectReason}, so it should be ${
          ASPECT_WORDS.find(([label]) => label === intent.aspect)?.[2]
        }, but it's ${actual ?? `${asset.width}×${asset.height}`}.`,
      });
    }

    const resolution = resolutionClass(asset.width, asset.height);
    const required: ResolutionClass | null = intent.needs4k || specs.minResolution === "4k"
      ? "4k"
      : specs.minResolution === "hd"
        ? "1080p"
        : null;
    if (resolution && required && RESOLUTION_RANK[resolution] < RESOLUTION_RANK[required]) {
      const why = intent.needs4k && intent.resolutionReason
        ? `named ${intent.resolutionReason}`
        : "your minimum in Settings";
      issues.push({
        issue: "low_resolution",
        severity: "minor",
        repair: null,
        detail: `${asset.width}×${asset.height} is below ${required === "4k" ? "4K (3840 px)" : "1080p (1920 px)"} — ${why}.`,
      });
    }
  }

  const hasSound = asset.modality === "video" || asset.modality === "audio";
  if (hasSound && asset.loudness) {
    const issue = loudnessIssue(asset.loudness, specs.loudnessTarget);
    if (issue) issues.push(issue);
  }

  return issues;
}

/** Too loud, too quiet or clipping for the target; null when the mix is fine or not judged. */
export function loudnessIssue(loudness: LoudnessMeasurement, target: LoudnessTarget): AuditIssue | null {
  if (target === "off") return null;
  const spec = LOUDNESS[target];
  const level = Math.round(loudness.integrated * 10) / 10;
  // Near-silence (ambient b-roll) isn't a mix to judge.
  if (level <= -70) return null;
  const parts: string[] = [];
  if (level < spec.target - spec.tolerance) parts.push(`Too quiet at ${level} LUFS`);
  else if (level > spec.target + spec.tolerance) parts.push(`Too loud at ${level} LUFS`);
  const peak = loudness.truePeak;
  if (peak != null && peak > MAX_TRUE_PEAK) {
    parts.push(`${parts.length ? "and peaks" : "Peaks"} at ${Math.round(peak * 10) / 10} dBTP, so it may distort`);
  }
  if (parts.length === 0) return null;
  return {
    issue: "loudness",
    severity: "minor",
    repair: null,
    detail: `${parts.join(" ")} — ${spec.label}${peak != null && peak > MAX_TRUE_PEAK ? " and peaks no higher than -1 dBTP" : ""}.`,
  };
}

/** Pull "I: -14.2 LUFS" and the true-peak "Peak: -0.8 dBFS" out of ffmpeg's ebur128 summary. */
export function parseEbur128Summary(stderr: string): LoudnessMeasurement | null {
  const summary = stderr.slice(stderr.lastIndexOf("Summary:"));
  if (!summary.startsWith("Summary:")) return null;
  const integrated = /I:\s*(-?[\d.]+|-inf)\s*LUFS/.exec(summary);
  if (!integrated || integrated[1] === "-inf") return null;
  const peakBlock = summary.slice(summary.indexOf("True peak:"));
  const peak = summary.includes("True peak:") ? /Peak:\s*(-?[\d.]+|-inf)\s*dBFS/.exec(peakBlock) : null;
  return {
    integrated: Number(integrated[1]),
    truePeak: peak && peak[1] !== "-inf" ? Number(peak[1]) : null,
  };
}
