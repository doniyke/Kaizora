// Anchored issue notes for the Decision Layer.
//
// Creators asked for feedback they can act on without hunting: the exact
// timestamp where an AI artifact or motion problem shows up, the exact region
// of an image, the exact passage of a document. Every analysis pipeline emits
// these as `frameNotes` on the evaluation, and coaching mode reads them back so
// its answer points at real positions instead of describing problems in the
// abstract.
import type { FrameNote, FrameNoteSeverity } from "./decisionLayerEvaluation";

export const MAX_FRAME_NOTES = 10;

const SEVERITY_RANK: Record<FrameNoteSeverity, number> = {
  critical: 0,
  moderate: 1,
  minor: 2,
};

const asText = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";

const firstText = (...values: unknown[]): string => {
  for (const value of values) {
    const text = asText(value);
    if (text) return text;
  }
  return "";
};

/**
 * Pull a numeric second offset out of a marker so timeline notes can be sorted
 * and rendered against the media. Returns null for spatial markers ("upper-left
 * quadrant") and structural ones ("Paragraph 3") — those have no position on a
 * clock and must never be presented as if they did.
 */
export function parseMarkerSeconds(marker: string): number | null {
  const trimmed = marker.trim();
  if (!trimmed) return null;

  // "1:02:03", "1:23.400", "0:04"
  const clock = trimmed.match(/(?:(\d+):)?(\d{1,3}):(\d{1,2}(?:\.\d+)?)/);
  if (clock) {
    const hours = clock[1] ? Number(clock[1]) : 0;
    const minutes = Number(clock[2]);
    const seconds = Number(clock[3]);
    if (
      Number.isFinite(hours) &&
      Number.isFinite(minutes) &&
      Number.isFinite(seconds)
    ) {
      return hours * 3600 + minutes * 60 + seconds;
    }
  }

  // "12.4s", "12 sec", "at 7 seconds"
  const bare = trimmed.match(/(\d+(?:\.\d+)?)\s*(?:s\b|sec\b|secs\b|seconds?\b)/i);
  if (bare) {
    const seconds = Number(bare[1]);
    if (Number.isFinite(seconds)) return seconds;
  }

  return null;
}

/** Seconds → "M:SS" (or "H:MM:SS" past an hour), the marker format the UI shows. */
export function formatMarkerSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const paddedSeconds = String(seconds).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${paddedSeconds}`
    : `${minutes}:${paddedSeconds}`;
}

function normalizeSeverity(value: unknown): FrameNoteSeverity {
  const text = asText(value).toLowerCase();
  if (text.startsWith("crit") || text.startsWith("high") || text === "blocker") {
    return "critical";
  }
  if (text.startsWith("min") || text.startsWith("low") || text === "nit") {
    return "minor";
  }
  return "moderate";
}

/**
 * Accept the loosely-shaped note objects the models return (field names drift
 * between pipelines) and turn them into the one shape the UI and coaching mode
 * consume. Anything without a position and an observation is dropped — a note
 * that can't be located is exactly the vague feedback this feature replaces.
 */
export function normalizeFrameNotes(
  raw: unknown,
  options: { markerPrefix?: string; limit?: number } = {},
): FrameNote[] {
  if (!Array.isArray(raw)) return [];
  const { markerPrefix, limit = MAX_FRAME_NOTES } = options;

  const notes: FrameNote[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;

    const rawMarker = firstText(
      item.marker,
      item.timestamp,
      item.time,
      item.region,
      item.location,
      item.passage,
      item.position,
    );
    const observation = firstText(
      item.observation,
      item.issue,
      item.problem,
      item.what,
      item.note,
    );
    if (!rawMarker || !observation) continue;

    const seconds =
      typeof item.seconds === "number" && Number.isFinite(item.seconds)
        ? item.seconds
        : parseMarkerSeconds(rawMarker);

    notes.push({
      marker: markerPrefix ? `${markerPrefix} · ${rawMarker}` : rawMarker,
      seconds,
      issueType:
        firstText(item.issueType, item.issue_type, item.type, item.category) ||
        "Issue",
      severity: normalizeSeverity(item.severity ?? item.priority),
      observation,
      fix: firstText(item.fix, item.action, item.how, item.solution) ||
        "No fix suggested.",
    });
  }

  // Timeline order when the notes sit on a clock, severity order otherwise.
  const allTimed = notes.length > 0 && notes.every((n) => n.seconds !== null);
  notes.sort((a, b) =>
    allTimed
      ? (a.seconds as number) - (b.seconds as number)
      : SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity],
  );

  return notes.slice(0, limit);
}

/**
 * Parse the pipe-delimited TIMELINE NOTES block the video pipeline asks for:
 * `0:12 | AI artifact | critical | observation | fix`
 */
export function parseFrameNoteLines(section: string | undefined): FrameNote[] {
  if (!section) return [];

  const rows = section
    .split("\n")
    // Strip one leading list marker only ("- ", "* ", "2. ") — a greedy class
    // would eat the leading digit of a timestamp and turn 0:12 into :12.
    .map((line) => line.replace(/^\s*(?:[-*•]\s*|\d{1,2}[.)]\s+)?/, "").trim())
    .filter((line) => line.includes("|"))
    .map((line) => {
      const parts = line.split("|").map((part) => part.trim());
      if (parts.length < 5) return null;
      return {
        marker: parts[0].replace(/^\[|\]$/g, "").trim(),
        issueType: parts[1],
        severity: parts[2],
        observation: parts[3],
        // Keep any stray pipes inside the fix rather than truncating it.
        fix: parts.slice(4).join(" | "),
      };
    })
    .filter(
      (row): row is NonNullable<typeof row> =>
        row !== null && !/^timestamp$/i.test(row.marker),
    );

  return normalizeFrameNotes(rows);
}

/** Render notes for a model prompt — one line each, position first. */
export function formatFrameNotesForPrompt(
  notes: FrameNote[] | undefined,
): string {
  if (!notes?.length) return "";
  return notes
    .map(
      (note) =>
        `[${note.marker}] ${note.issueType} (${note.severity}) — ${note.observation} → Fix: ${note.fix}`,
    )
    .join("\n");
}
