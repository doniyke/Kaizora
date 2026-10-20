// Phase 2 classification: the prompt every library asset is classified with,
// and the normalizer that turns whatever the model returned into something
// the library can filter on.
//
// Pure — the node:test suite loads this file directly.

import type { LibraryModality } from "./media.ts";

/**
 * Usage-rights flags are a fixed vocabulary, not free text, so the library
 * can filter on them and auto-listing can refuse anything carrying one. A
 * flag means "a person should check the paperwork", not "this is infringing".
 */
export const USAGE_RIGHTS_FLAGS = {
  identifiable_person: "Recognizable person — needs a model release",
  minor: "Child or minor visible",
  third_party_logo: "Third-party logo or trademark",
  copyrighted_character: "Copyrighted character or franchise",
  copyrighted_music: "Recognizable commercial music",
  watermark: "Watermark or stock overlay",
  stock_content: "Looks like licensed stock",
  private_property: "Identifiable artwork, landmark or private property",
  sensitive_content: "Sensitive content (nudity, violence, medical)",
  personal_data: "Personal data (names, contact details, IDs)",
} as const;

export type UsageRightsFlag = keyof typeof USAGE_RIGHTS_FLAGS;

export function isUsageRightsFlag(value: string): value is UsageRightsFlag {
  return Object.prototype.hasOwnProperty.call(USAGE_RIGHTS_FLAGS, value);
}

export interface LibraryClassification {
  title: string;
  description: string;
  contentType: string;
  styleTags: string[];
  subjectTags: string[];
  usageRightsFlags: UsageRightsFlag[];
  language: string | null;
  qualityNotes: string | null;
  confidence: number | null;
  /** As the model read them from folder and file names; check with groundedName before storing. */
  client: string | null;
  campaign: string | null;
}

export interface ClassificationContext {
  fileName: string;
  folderPath: string;
  modality: LibraryModality;
  /** What probing found: dimensions, duration, codecs. */
  facts?: Record<string, unknown>;
  /** Text content for text/document assets, already truncated. */
  textExcerpt?: string | null;
}

export function buildClassificationPrompt(context: ClassificationContext): string {
  const flags = Object.entries(USAGE_RIGHTS_FLAGS)
    .map(([key, label]) => `- "${key}": ${label}`)
    .join("\n");

  const facts = context.facts && Object.keys(context.facts).length > 0
    ? JSON.stringify(context.facts)
    : "none";

  const excerpt = context.textExcerpt
    ? `\n\nTEXT CONTENT (excerpt):\n"""\n${context.textExcerpt}\n"""`
    : "";

  return `You are KAIZORA's library classifier. An agency has imported a large archive of creative assets. Classify this one so it can be searched, filtered and checked for usage-rights risk.

FILE: ${context.fileName}
FOLDER: ${context.folderPath || "(root)"}
MODALITY: ${context.modality}
TECHNICAL FACTS: ${facts}${excerpt}

The folder and file name are written by people and are often meaningful (client, campaign, season, shot type) — use them, but trust what you can see or hear over the name.

Return ONLY valid JSON with exactly these keys:
{
  "title": "short human title, max 80 chars, no file extension",
  "description": "1-2 sentences describing what the asset shows/contains and what it could be used for",
  "content_type": "what kind of asset this is, 1-4 words, lower case (e.g. product photo, lifestyle photo, social ad, b-roll, explainer video, podcast episode, jingle, voiceover, blog article, logo, illustration, presentation)",
  "style_tags": ["3-8 lower-case visual/sonic/writing style tags, e.g. minimal, warm tones, cinematic, flat illustration, upbeat"],
  "subject_tags": ["3-8 lower-case tags for what is in it, e.g. sneakers, beach, team meeting, city at night"],
  "usage_rights_flags": ["zero or more keys from the list below — only when you actually observe the issue"],
  "language": "ISO 639-1 code of any spoken or written language, or null",
  "quality_notes": "one short sentence on technical quality issues, or null",
  "confidence": 0-100,
  "client": "the client or brand this work was made for, copied from the FOLDER or FILE name, or null",
  "campaign": "the campaign or project it belongs to, copied from the FOLDER or FILE name, or null"
}

USAGE RIGHTS FLAG KEYS:
${flags}

Rules:
- Use only the flag keys listed. Do not invent new ones. An empty array is the right answer when nothing applies.
- Flag "identifiable_person" whenever a real person's face is clearly recognizable, even if they look like a model.
- Flag "copyrighted_character" only for a specific existing character (named, or with that character's signature costume, emblem or markings), not for an original character that shares common traits with a famous one or uses a familiar studio style such as Disney- or Pixar-like 3D, anime or classic cartoon.
- Do not guess about things you cannot see or hear.
- "client" and "campaign" come only from the FOLDER and FILE text, written as they appear there. A logo or product you can see is not the client. Use null unless a folder or file name clearly names one; generic folder names (Exports, Final, Reels, Stills, Video, Images, Assets) are neither.`;
}

const MAX_TAGS = 8;
const MAX_TAG_LENGTH = 40;

function cleanString(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function cleanTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const tags = value
    .filter((tag): tag is string => typeof tag === "string")
    .map((tag) => tag.replace(/\s+/g, " ").trim().toLowerCase())
    .filter((tag) => tag.length > 0 && tag.length <= MAX_TAG_LENGTH);
  return Array.from(new Set(tags)).slice(0, MAX_TAGS);
}

/** Pull the first JSON object out of a model reply that may be wrapped in a code fence. */
export function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start === -1 || end <= start) return null;
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      return null;
    }
  }
}

/**
 * Whatever came back, produce a classification the database will accept:
 * tags lower-cased and capped, flags restricted to the vocabulary, numbers
 * clamped. A reply that is not an object at all returns null so the caller
 * can retry rather than store an empty classification.
 */
export function normalizeClassification(
  raw: unknown,
  fallbackTitle: string,
): LibraryClassification | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;

  const flags = Array.isArray(record.usage_rights_flags)
    ? record.usage_rights_flags
        .filter((flag): flag is string => typeof flag === "string")
        .map((flag) => flag.trim().toLowerCase())
        .filter(isUsageRightsFlag)
    : [];

  const confidence = Number(record.confidence);
  const language = cleanString(record.language, 8).toLowerCase();
  const qualityNotes = cleanString(record.quality_notes, 300);

  return {
    title: cleanString(record.title, 80) || fallbackTitle,
    description: cleanString(record.description, 600),
    contentType: cleanString(record.content_type, 40).toLowerCase() || "unclassified",
    styleTags: cleanTags(record.style_tags),
    subjectTags: cleanTags(record.subject_tags),
    usageRightsFlags: Array.from(new Set(flags)),
    language: language && language !== "null" ? language : null,
    qualityNotes: qualityNotes && qualityNotes.toLowerCase() !== "null" ? qualityNotes : null,
    confidence: Number.isFinite(confidence)
      ? Math.min(Math.max(Math.round(confidence), 0), 100)
      : null,
    client: cleanName(record.client),
    campaign: cleanName(record.campaign),
  };
}

function cleanName(value: unknown): string | null {
  const name = cleanString(value, 80);
  return name && name.toLowerCase() !== "null" ? name : null;
}

const squash = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * A client or campaign name the model offered, kept only if it really is in
 * the folder or file name (ignoring case, spaces and punctuation, so
 * "Acme Corp" matches "acme_corp"). The model can't invent a client.
 */
export function groundedName(name: string | null, folderPath: string, fileName: string): string | null {
  if (!name) return null;
  const needle = squash(name);
  if (needle.length < 2) return null;
  return squash(`${folderPath} ${fileName}`).includes(needle) ? name : null;
}
