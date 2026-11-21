// Captions for video results (Social preset, §14 "captions … where
// supported"): words transcribed with timings (fal-ai/whisper, verified
// 2026-10-30), grouped into short readable lines, written as SRT/VTT files,
// and optionally burned into a copy of the video (ffmpeg + libass, with a
// bundled SIL OFL font). An AI transcript: shown as such. Pure.

import { z } from "zod";

export const CAPTIONS_ACTION_KEY = "remix_project_captions";
export const CAPTIONS_MODEL = "fal-ai/whisper";
export const MAX_CAPTION_VIDEO_SECONDS = 300;
export const CAPTIONS_NOTE = "Captions transcribed by AI from the video's speech: check the words before publishing.";

/** Languages offered; "auto" lets the model detect it. */
export const CAPTION_LANGUAGES = ["auto", "en", "es", "fr", "de", "it", "pt", "nl", "hi", "ar", "ja", "ko", "zh"] as const;

export const captionOptionsSchema = z
  .object({
    burn: z.boolean().default(true),
    language: z.enum(CAPTION_LANGUAGES).default("auto"),
  })
  .strict();
export type CaptionOptions = z.infer<typeof captionOptionsSchema>;

/** Said when the words can't be drawn on the video (no bundled font has that script): the files still come. */
export const CAPTIONS_FILES_ONLY_NOTE =
  "Captions transcribed by AI: the SRT and VTT files are ready (add them in your editor or when you post). Drawing them onto the video isn't available for this language yet.";

/**
 * Fonts bundled for burned-in captions (lib/remix/fonts, both free licenses). Liberation Sans draws
 * Latin, Greek and Cyrillic; DejaVu Sans also draws Arabic and Hebrew (Charles 2026-11-20: "Add captions
 * didn't work … Maybe because the video is in Arabic": Liberation has no Arabic letters, so every one
 * was drawn as an empty box). No bundled font draws Hindi, Japanese, Korean or Chinese.
 */
export const CAPTION_FONTS = [
  { style: "Caption", name: "Liberation Sans", file: "LiberationSans-Bold.ttf" },
  { style: "CaptionWide", name: "DejaVu Sans", file: "DejaVuSans-Bold.ttf" },
] as const;
export type CaptionStyle = (typeof CAPTION_FONTS)[number]["style"];

// Latin, Greek, Cyrillic, general punctuation, currency and letterlike symbols (Liberation Sans).
const LATIN_TEXT = /^[\s -ɏ̀-ͯͰ-ԯḀ-ỿ -⁯₠-⃏℀-⅏]*$/u;
// The same plus Hebrew and Arabic (DejaVu Sans).
const WIDE_TEXT = /^[\s -ɏ̀-ͯͰ-ԯ֐-׿؀-ۿݐ-ݿḀ-ỿ -⁯₠-⃏℀-⅏יִ-ﭏﭐ-﷿ﹰ-﻿]*$/u;

/** The caption style (font) that draws this line, or null when no bundled font has its letters. */
export function captionStyleFor(text: string): CaptionStyle | null {
  if (LATIN_TEXT.test(text)) return "Caption";
  if (WIDE_TEXT.test(text)) return "CaptionWide";
  return null;
}

/** True when every line can be drawn on the video with the bundled fonts. */
export function canBurnCaptions(cues: Cue[]): boolean {
  return cues.every((c) => captionStyleFor(c.text) !== null);
}

export const CAPTION_FILES = ["captions.srt", "captions.vtt", "captioned.mp4"] as const;
export type CaptionFile = (typeof CAPTION_FILES)[number];

export function captionFolder(ownerId: string, versionId: string): string {
  return `${ownerId}/captions/${versionId}`;
}

export function buildWhisperInput(audioUrl: string, options: CaptionOptions) {
  return { audio_url: audioUrl, task: "transcribe", chunk_level: "word", ...(options.language !== "auto" ? { language: options.language } : {}) };
}

export type Word = { text: string; start: number; end: number };
export type Cue = { start: number; end: number; text: string };

/** Word timings from the model's answer; words without a usable time are dropped. */
export function parseWhisperWords(data: unknown): Word[] {
  const chunks = (data as { chunks?: unknown })?.chunks;
  if (!Array.isArray(chunks)) return [];
  const words: Word[] = [];
  for (const c of chunks) {
    const ts = (c as { timestamp?: unknown })?.timestamp;
    const text = String((c as { text?: unknown })?.text ?? "").replace(/\s+/g, " ").trim();
    if (!text || !Array.isArray(ts) || typeof ts[0] !== "number") continue;
    const start = Math.max(0, ts[0]);
    const end = typeof ts[1] === "number" && ts[1] > start ? ts[1] : start + 0.4;
    words.push({ text, start, end });
  }
  return words.sort((a, b) => a.start - b.start);
}

const MAX_LINE_CHARS = 42;
const MAX_CUE_SECONDS = 3.5;

/** Short caption lines: at most 42 characters and 3.5 seconds, breaking after sentence ends. */
export function groupIntoCues(words: Word[]): Cue[] {
  const cues: Cue[] = [];
  let current: Word[] = [];
  const flush = () => {
    if (!current.length) return;
    cues.push({ start: current[0].start, end: current[current.length - 1].end, text: current.map((w) => w.text).join(" ") });
    current = [];
  };
  for (const word of words) {
    const text = [...current.map((w) => w.text), word.text].join(" ");
    if (current.length && (text.length > MAX_LINE_CHARS || word.end - current[0].start > MAX_CUE_SECONDS)) flush();
    current.push(word);
    // Sentence ends, the Arabic and Urdu marks included.
    if (/[.!?…؟۔]$/.test(word.text)) flush();
  }
  flush();
  // A cue never overlaps the next one.
  for (let i = 0; i < cues.length - 1; i++) cues[i].end = Math.min(cues[i].end, cues[i + 1].start);
  return cues;
}

const pad = (n: number, w = 2) => String(Math.floor(n)).padStart(w, "0");
function clock(seconds: number, sep: "," | "."): string {
  const ms = Math.round(seconds * 1000);
  return `${pad(ms / 3_600_000)}:${pad((ms / 60_000) % 60)}:${pad((ms / 1000) % 60)}${sep}${pad(ms % 1000, 3)}`;
}

export function toSrt(cues: Cue[]): string {
  return cues.map((c, i) => `${i + 1}\n${clock(c.start, ",")} --> ${clock(c.end, ",")}\n${c.text}\n`).join("\n");
}

export function toVtt(cues: Cue[]): string {
  return `WEBVTT\n\n${cues.map((c) => `${clock(c.start, ".")} --> ${clock(c.end, ".")}\n${c.text}\n`).join("\n")}`;
}

function assTime(seconds: number): string {
  const cs = Math.round(seconds * 100);
  return `${Math.floor(cs / 360000)}:${pad((cs / 6000) % 60)}:${pad((cs / 100) % 60)}.${pad(cs % 100)}`;
}

/** Text inside an ASS event: braces and backslashes would be read as style codes. */
const assText = (t: string) => t.replace(/\\/g, "\\\\").replace(/[{}]/g, "").replace(/\n/g, "\\N");

/**
 * Burned-in style: bold white with a black outline, centred near the bottom,
 * sized to the frame (social-video readable on a phone). Each line is drawn
 * with the bundled font that has its letters (captionStyleFor).
 */
export function toAss(cues: Cue[], size: { width: number; height: number }): string {
  const short = Math.min(size.width, size.height);
  const fontSize = Math.max(18, Math.round(short * 0.06));
  const outline = Math.max(2, Math.round(short * 0.005));
  const marginV = Math.round(size.height * 0.08);
  const margin = Math.round(size.width * 0.06);
  const style = (font: string, name: string) =>
    `Style: ${name},${font},${fontSize},&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,${outline},0,2,${margin},${margin},${marginV},1`;
  return [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${size.width}`,
    `PlayResY: ${size.height}`,
    "WrapStyle: 0",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    ...CAPTION_FONTS.map((f) => style(f.name, f.style)),
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...cues.map((c) => `Dialogue: 0,${assTime(c.start)},${assTime(c.end)},${captionStyleFor(c.text) ?? "Caption"},,0,0,0,,${assText(c.text)}`),
    "",
  ].join("\n");
}
