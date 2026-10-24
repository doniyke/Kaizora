// The posting agent's rules: each platform's caption limits, and when the
// next posts go out on a brand's schedule (in the brand's own time zone).
//
// Pure — the node:test suite loads this file directly.

import type { Platform } from "./catalog.ts";

export const CAPTION_LIMITS: Record<Platform, { caption: number; hashtags: number | null; title: number | null }> = {
  instagram: { caption: 2200, hashtags: 30, title: null },
  tiktok: { caption: 2200, hashtags: null, title: null },
  youtube: { caption: 5000, hashtags: null, title: 100 },
};

/** Cut to a length without splitting an emoji or other surrogate pair. */
export function truncate(text: string, max: number): string {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  return chars.slice(0, Math.max(0, max - 1)).join("").trimEnd() + "…";
}

/** A caption the platform will accept: trimmed, within length, Instagram's hashtag cap kept. */
export function normalizeCaption(platform: Platform, caption: string): string {
  let text = (caption ?? "").replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (platform === "youtube") text = text.replace(/[<>]/g, "");
  const limit = CAPTION_LIMITS[platform];
  if (limit.hashtags !== null) {
    let seen = 0;
    text = text.replace(/#[\p{L}\p{N}_]+/gu, (tag) => {
      seen += 1;
      return seen <= limit.hashtags! ? tag : "";
    }).replace(/[ \t]{2,}/g, " ").trim();
  }
  return truncate(text, limit.caption);
}

/** YouTube needs a title: the one given, else the caption's first line. No angle brackets allowed. */
export function youtubeTitle(title: string | null | undefined, caption: string, fallback: string): string {
  const candidate = (title ?? "").trim() || caption.split("\n").find((line) => line.trim())?.trim() || fallback;
  return truncate(candidate.replace(/[<>]/g, "").replace(/\s+/g, " ").trim() || fallback, CAPTION_LIMITS.youtube.title!);
}

export interface PostingPlan {
  start_date: string | null;
  time: string;
  timezone: string;
  spacing_hours: number;
}

export const DEFAULT_POSTING: PostingPlan = {
  start_date: null,
  time: "17:00",
  timezone: "UTC",
  spacing_hours: 24,
};

export function isTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || !value) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function normalizePosting(value: unknown): PostingPlan {
  const input = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const time = typeof input.time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(input.time) ? input.time : DEFAULT_POSTING.time;
  const startDate = typeof input.start_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.start_date) ? input.start_date : null;
  const spacing = Math.round(Number(input.spacing_hours));
  return {
    start_date: startDate,
    time,
    timezone: isTimeZone(input.timezone) ? input.timezone : DEFAULT_POSTING.timezone,
    spacing_hours: Number.isFinite(spacing) && spacing >= 1 && spacing <= 24 * 14 ? spacing : DEFAULT_POSTING.spacing_hours,
  };
}

/** Minutes the zone is ahead of UTC at that instant. */
function zoneOffsetMinutes(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(new Date(instant));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  return Math.round((asUtc - Math.floor(instant / 60_000) * 60_000) / 60_000);
}

/** A wall-clock date and time in a zone, as the UTC instant it happens. */
export function zonedTime(date: string, time: string, timeZone: string): Date {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const first = wall - zoneOffsetMinutes(wall, timeZone) * 60_000;
  // Near a daylight-saving change the offset at the guess and at the answer differ.
  const second = wall - zoneOffsetMinutes(first, timeZone) * 60_000;
  return new Date(second);
}

/** Today's date in a zone, as YYYY-MM-DD. */
export function dateInZone(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/**
 * When `count` posts go out: from the plan's start date (or the first slot
 * after `notBefore`), at the plan's time, spaced by the plan's hours. Never
 * in the past.
 */
export function postTimes(plan: PostingPlan, count: number, notBefore: Date): Date[] {
  if (count <= 0) return [];
  const startDate = plan.start_date ?? dateInZone(notBefore, plan.timezone);
  let first = zonedTime(startDate, plan.time, plan.timezone);
  const step = plan.spacing_hours * 3_600_000;
  // Missed today's slot (or a start date in the past): move to the next slot.
  while (first.getTime() < notBefore.getTime()) {
    first = new Date(first.getTime() + Math.max(step, 3_600_000));
  }
  return Array.from({ length: count }, (_, index) => new Date(first.getTime() + index * step));
}
