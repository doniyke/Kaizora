// The check agent's rules: does a submitted file fit the deliverable it was
// made for — the right kind of media, the platform's shape, a sensible
// length, sharp enough, mixed at the right level — and is it whole?
//
// "Blocking" means the file can't be used as this deliverable (wrong shape
// for Reels, a video that stops early). On autopilot the agent sends those
// back to the creator by itself; otherwise the brand sees them first. The
// rest are notes.
//
// Pure — the node:test suite loads this file directly.

import type { ProbeFacts } from "../agency/auditRules.ts";
import {
  aspectLabel,
  loudnessIssue,
  type LoudnessMeasurement,
} from "../agency/deliveryFormat.ts";
import type { DeliverableFormat, DeliverableModality } from "./catalog.ts";

export type CheckIssue =
  | "unreadable"
  | "truncated"
  | "wrong_media"
  | "wrong_aspect"
  | "too_long"
  | "too_short"
  | "low_resolution"
  | "no_sound"
  | "loudness";

export interface DeliveryCheck {
  issue: CheckIssue;
  blocking: boolean;
  detail: string;
}

export interface SubmittedFile {
  modality: DeliverableModality | "other";
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  facts: ProbeFacts;
  loudness: LoudnessMeasurement | null;
}

const ASPECT_NAMES: Record<string, string> = {
  "9:16": "vertical 9:16",
  "16:9": "widescreen 16:9",
  "1:1": "square 1:1",
  "4:5": "portrait 4:5",
};

/** Short edge in pixels social platforms treat as full HD. */
const FULL_HD_SHORT_EDGE = 1080;

export function checkDelivery(format: DeliverableFormat, file: SubmittedFile): DeliveryCheck[] {
  const checks: DeliveryCheck[] = [];

  if (!file.facts.fetched || !file.facts.parsed) {
    checks.push({
      issue: "unreadable",
      blocking: true,
      detail: "We couldn't open this file. Export it again and re-upload.",
    });
    return checks;
  }

  if (file.modality !== format.modality) {
    checks.push({
      issue: "wrong_media",
      blocking: true,
      detail: `This deliverable needs ${mediaName(format.modality)}, and this file is ${mediaName(file.modality)}.`,
    });
    return checks;
  }

  if (file.facts.tailDecodes === false) {
    checks.push({
      issue: "truncated",
      blocking: true,
      detail: "The file stops early — the upload or export may not have finished.",
    });
  }

  if (format.modality !== "audio" && format.aspect && file.width && file.height) {
    const actual = aspectLabel(file.width, file.height);
    if (actual !== format.aspect) {
      checks.push({
        issue: "wrong_aspect",
        blocking: true,
        detail: `${format.label} needs ${ASPECT_NAMES[format.aspect] ?? format.aspect}, and this is ${
          actual ? ASPECT_NAMES[actual] ?? actual : `${file.width}×${file.height}`
        }.`,
      });
    }
  }

  if (format.modality !== "image" && file.durationSeconds) {
    const seconds = Math.round(file.durationSeconds);
    if (format.hardMaxSeconds && file.durationSeconds > format.hardMaxSeconds + 0.5) {
      checks.push({
        issue: "too_long",
        blocking: true,
        detail: `${seconds} s is longer than ${format.label}s can be (${format.hardMaxSeconds} s).`,
      });
    } else if (format.maxSeconds && file.durationSeconds > format.maxSeconds * 1.1) {
      checks.push({
        issue: "too_long",
        blocking: false,
        detail: `${seconds} s is longer than the ${format.maxSeconds} s this deliverable was planned for.`,
      });
    } else if (format.minSeconds && file.durationSeconds < format.minSeconds * 0.9) {
      checks.push({
        issue: "too_short",
        blocking: false,
        detail: `${seconds} s is shorter than the ${format.minSeconds} s this deliverable was planned for.`,
      });
    }
  }

  if (format.modality !== "audio" && file.width && file.height) {
    const shortEdge = Math.min(file.width, file.height);
    if (shortEdge < FULL_HD_SHORT_EDGE) {
      checks.push({
        issue: "low_resolution",
        blocking: false,
        detail: `${file.width}×${file.height} is below full HD (1080 px on the short side), so it may look soft.`,
      });
    }
  }

  if (format.modality === "video" && file.facts.hasAudioStream === false) {
    checks.push({ issue: "no_sound", blocking: false, detail: "This video has no sound." });
  }

  if (format.modality !== "image" && file.loudness) {
    const loudness = loudnessIssue(file.loudness, "social");
    if (loudness) checks.push({ issue: "loudness", blocking: false, detail: loudness.detail });
  }

  return checks;
}

export function blockingChecks(checks: DeliveryCheck[]): DeliveryCheck[] {
  return checks.filter((check) => check.blocking);
}

/** The check agent's note to the creator when it sends a file back. */
export function agentChangeRequest(checks: DeliveryCheck[]): string {
  const blocking = blockingChecks(checks);
  if (blocking.length === 0) return "";
  const lines = blocking.map((check) => `• ${check.detail}`);
  return `Before the brand reviews this, please fix:\n${lines.join("\n")}`;
}

function mediaName(modality: DeliverableModality | "other"): string {
  switch (modality) {
    case "video":
      return "a video";
    case "image":
      return "a photo";
    case "audio":
      return "audio";
    default:
      return "another kind of file";
  }
}
