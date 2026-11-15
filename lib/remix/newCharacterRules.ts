// "New character" (Charles 2026-11-09: "what if you needed to create a
// character?"): a person made from a description, saved as a character
// reference so every remix keeps them consistent. Pure (no server imports).

import { z } from "zod";
import { ELEMENT_DESCRIPTION_MAX } from "./elementGenRules.ts";

/** Text-to-image (no reference needed); $0.15 per image on fal.ai (Nano Banana Pro). */
export const NEW_CHARACTER_MODEL = "fal-ai/nano-banana-pro";
/** Charged like one generated image (the superadmin's image price). */
export const NEW_CHARACTER_ACTION_KEY = "remix_image";

export const newCharacterSchema = z
  .object({
    description: z.string().trim().min(5).max(ELEMENT_DESCRIPTION_MAX),
  })
  .strict();

/**
 * The image prompt: a clean, reusable character sheet. The creator's words are
 * quoted as a description (data), and the person is always an original,
 * fictional one: never a real or famous person.
 */
export function buildCharacterPrompt(description: string): string {
  const quoted = description.replace(/\s+/g, " ").replace(/"/g, "'").trim();
  return [
    "Character reference sheet of one original, fictional person (not a real or famous person).",
    `Description: "${quoted}".`,
    "Full body, standing, facing the camera, neutral relaxed pose, arms by the sides.",
    "Plain light grey studio background, soft even lighting, sharp focus on the face and clothing, photorealistic, no text, no logos, no watermark, no other people.",
  ].join(" ");
}

export function characterPath(userId: string, id: string): string {
  return `${userId}/character-${id}.png`;
}

/** The first image URL from the model's answer. */
export function parseCharacterOutput(data: unknown): { ok: true; url: string } | { ok: false; error: string } {
  const url = (data as { images?: Array<{ url?: string }> } | null)?.images?.[0]?.url;
  return typeof url === "string" && url.startsWith("https://") ? { ok: true, url } : { ok: false, error: "The image model returned no picture." };
}
