// The remake brief the Decision Layer hands to the Remix Studio (Charles 2026-11-17: "The decision
// layer agent needs to send over a more detailed remix remake prompt to the remix studio agent. The
// more detailed the better.").
//
// The remix plan is written for the creator to read. Under it, the same answer carries a STUDIO
// BRIEF in the studio's own brief format (FORMAT / SOURCES OF TRUTH / SHOTS / PERFORMANCE / LOOK /
// SOUND / AVOID), written from the whole evaluation, frame notes included. The studio plans a full
// brief word for word (up to 6,000 characters) instead of condensing the request into its own short
// one, so every detail reaches the video model's director.
//
// Pure — the node:test suite loads this file directly.

import { INSTRUCTION_MAX } from "./remix/blueprintRules.ts";
import { isFullBrief } from "./remix/promptEnhanceRules.ts";

export const STUDIO_BRIEF_MARKER = "=== STUDIO BRIEF ===";
/** Asked for: room is left under the studio's limit. */
export const STUDIO_BRIEF_TARGET = 5000;

const SECTIONS = ["FORMAT:", "SOURCES OF TRUTH:", "SHOTS:", "PERFORMANCE:", "LOOK:", "SOUND:", "AVOID:"];

/** The part of the remix-plan prompt that asks for the studio brief. */
export function studioBriefInstructions(): string {
  return [
    "AFTER THE PLAN, write the STUDIO BRIEF: the exact production brief the KAIZORA Remix Studio will remake this content from.",
    "It goes to the studio's AI video (or image) model word for word, so it must stand on its own and be as detailed and exact as you can make it: the more detail, the better the remake.",
    "",
    `Start it with this line on its own: ${STUDIO_BRIEF_MARKER}`,
    "Then these labelled sections, each starting a new line, in this order:",
    "FORMAT: the length in seconds (the original's length, or 5, 10 or 15), the shape (9:16, 16:9, 1:1 or 4:5), the kind of piece (e.g. luxury product ad, UGC testimonial) and how it is filmed (handheld phone, locked-off tripod, gimbal, slider). For a still, say image instead of a length.",
    "SOURCES OF TRUTH: one line per thing that must stay identical, from the uploaded files: each person (face, hair, skin tone, build, the exact clothes and accessories), each product (shape, materials, colours, logo, lettering, parts), the place. Call them by what they are (\"the woman in the black t-shirt\", \"the silver-and-gold helmet\") or \"the uploaded video\" / \"the uploaded image\"; never by a number.",
    "SHOTS: a timeline covering the whole length, one line per beat with its seconds (0-2s, 2-5s…): framing, lens, camera move, action, and how the beat fixes what the evaluation found at that moment (e.g. \"medium shot, her eyes stay in frame, no push-in\"). Keep what already works.",
    "PERFORMANCE: expression, energy, gestures, eye line. If anyone speaks or there is a voiceover, the exact words in quotes (keep the original's words when they work), about 2.4 words a second, ending before the last half second.",
    "LOOK: light (direction, colour temperature), lens and depth of field, colour grade, texture, realism.",
    "SOUND: voice style, room sound, effects with their timing, music or none, and levels (speech clear over the music).",
    "AVOID: the weaknesses the evaluation found, by name, plus extra people, on-screen text or watermarks, warped hands or faces, changed logos or labels, different clothes.",
    "",
    `Rules for the brief: plain text, no markdown symbols or emoji; everything is made in the studio, so name no other app or tool; never invent product facts, prices or claims; be concrete (colours, materials, positions, timings); up to ${STUDIO_BRIEF_TARGET.toLocaleString("en-US")} characters.`,
  ].join("\n");
}

/**
 * The plan the creator reads, and the studio brief under it (null when it is missing or isn't a
 * full brief: the hand-off then sends the plan, as before).
 */
export function splitRemixPlan(text: string): { plan: string; brief: string | null } {
  const at = text.search(/^[ \t]*[=#*\-]*[ \t]*STUDIO BRIEF[ \t]*[=#*:\-]*[ \t]*$/im);
  if (at < 0) return { plan: text.trim(), brief: null };
  const plan = text.slice(0, at).trim();
  let brief = text
    .slice(at)
    .replace(/^[^\n]*\n?/, "")
    .replace(/\r\n/g, "\n")
    // Markdown the model added anyway.
    .replace(/\*\*|__|`/g, "")
    .replace(/^#+\s*/gm, "");
  // Each label on its own line, also when the model ran them together or bulleted them.
  for (const label of SECTIONS) {
    brief = brief.replace(new RegExp(`^[ \\t]*[-•][ \\t]*(${label})`, "gm"), "$1");
    brief = brief.replace(new RegExp(`([^\\n])[ \\t]+(${label})`, "g"), "$1\n$2");
  }
  brief = brief.replace(/\n{3,}/g, "\n\n").trim();
  if (!isFullBrief(brief)) return { plan: plan || text.trim(), brief: null };
  // Too long: cut at the last whole line that fits.
  if (brief.length > INSTRUCTION_MAX) brief = brief.slice(0, INSTRUCTION_MAX).replace(/\n[^\n]*$/, "").trim();
  return { plan, brief };
}
