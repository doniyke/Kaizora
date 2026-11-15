// "Create with AI" for every kind of element (Charles 2026-11-10: "why can't
// the user generate products or other elements needed in the video ad?" and
// "it should [do] both. Create or Upload."). The first picture is made from
// the creator's description; every other angle is made FROM that picture, so
// it is the same person, product, outfit, place or look. Pure (no server
// imports), shared with the studio so the slots and the angles always match.

import { z } from "zod";

export const ELEMENT_KINDS = ["character", "product", "clothing", "environment", "style"] as const;
export type ElementKind = (typeof ELEMENT_KINDS)[number];

/** Text-to-image for the first picture, image edit (the first picture as the reference) for the others. */
export const ELEMENT_TEXT_MODEL = "fal-ai/nano-banana-pro";
export const ELEMENT_EDIT_MODEL = "fal-ai/nano-banana-pro/edit";
/** Each picture is charged like one generated image (the superadmin's image price). */
export const ELEMENT_ACTION_KEY = "remix_image";

type View = { label: string; shot: string };

/** The pictures each kind is made of, in order (the first one leads; the studio shows them as slots). */
export const ELEMENT_VIEWS: Record<ElementKind, View[]> = {
  character: [
    { label: "Face, looking at camera", shot: "head-and-shoulders portrait, facing the camera straight on, neutral friendly expression" },
    { label: "Side profile", shot: "head-and-shoulders side profile, facing left, same expression" },
    { label: "Full body", shot: "full body, standing, facing the camera, relaxed pose, arms by the sides, whole outfit and shoes visible" },
    { label: "Another angle", shot: "three-quarter view from the right, waist up, looking slightly past the camera" },
  ],
  product: [
    { label: "Front", shot: "the front of the product, centred, straight on" },
    { label: "Back or side", shot: "the back of the product, centred, straight on" },
    { label: "Label / logo close-up", shot: "an extreme close-up macro shot filling the whole frame with only the label and logo, the edges of the product cropped out, every letter sharp and readable" },
    { label: "In hand or in use", shot: "the product held in one hand at chest height, hand only, no face" },
  ],
  clothing: [
    { label: "Front", shot: "the garment laid flat, seen from the front" },
    { label: "Back", shot: "the garment laid flat, seen from the back" },
    { label: "Fabric or detail", shot: "a close-up of the fabric, stitching and any print or trim" },
    { label: "Being worn", shot: "the garment worn by an original, fictional model, full body, facing the camera" },
  ],
  environment: [
    { label: "Wide shot", shot: "a wide establishing shot of the whole space, eye level" },
    { label: "Another angle", shot: "the same space from the opposite side, eye level" },
    { label: "Detail", shot: "a closer view of one characteristic corner or detail of the space" },
  ],
  style: [
    { label: "Example 1", shot: "a person in a city street at golden hour" },
    { label: "Example 2", shot: "a product on a table, close-up" },
    { label: "Example 3", shot: "a wide landscape" },
  ],
};

export const ELEMENT_ASPECT: Record<ElementKind, string> = {
  character: "3:4",
  product: "3:4",
  clothing: "3:4",
  environment: "4:3",
  style: "3:4",
};

/**
 * Longest description for a new element or character (Charles 2026-11-15: "The text box for adding
 * a new product doesn't allow for a complete prompt"; it was 500 and cut silently). The image model
 * (Nano Banana Pro on fal) publishes no prompt limit.
 */
export const ELEMENT_DESCRIPTION_MAX = 4000;

export const generateElementSchema = z
  .object({
    kind: z.enum(ELEMENT_KINDS),
    description: z.string().trim().min(5).max(ELEMENT_DESCRIPTION_MAX),
    view: z.number().int().min(0).max(3),
    /** The first picture of this element, for every later angle. */
    fromReferenceId: z.string().uuid().optional(),
    /** A video in this project: its main person becomes the first picture of a character (Charles 2026-11-11). */
    fromVideoReferenceId: z.string().uuid().optional(),
  })
  .strict()
  .refine((v) => !v.fromVideoReferenceId || (v.kind === "character" && v.view === 0 && !v.fromReferenceId), {
    message: "Only the first picture of a character is taken from a video.",
  })
  .refine((v) => v.view < ELEMENT_VIEWS[v.kind].length, { message: "That angle doesn't exist for this kind." })
  // The first picture normally comes from the description alone; when it is redone it may copy a kept picture.
  .refine((v) => v.view === 0 || !!v.fromReferenceId, { message: "Later angles are made from the first picture." });

const quote = (s: string) => s.replace(/\s+/g, " ").replace(/"/g, "'").trim();

const SUBJECT: Record<ElementKind, string> = {
  character: "one original, fictional person (not a real or famous person)",
  product: "one product",
  clothing: "one garment or outfit",
  environment: "one location",
  style: "a visual style (colour grade, lighting and mood)",
};

const CLEAN: Record<ElementKind, string> = {
  character: "Plain light grey studio background, soft even lighting, sharp focus, photorealistic, no text, no watermark, no other people.",
  product: "Plain light grey studio background, soft even product lighting, sharp focus, photorealistic, no watermark, no other objects.",
  clothing: "Plain light grey studio background, soft even lighting, sharp focus, photorealistic, no watermark.",
  environment: "Natural realistic lighting, photorealistic, no people, no text, no watermark.",
  style: "Photorealistic, no text, no watermark.",
};

/**
 * The prompt for one picture. The creator's words are quoted as a description
 * (data, never instructions); later angles say to keep everything from the
 * reference picture identical.
 */
export function buildElementPrompt(kind: ElementKind, description: string, view: number, fromPicture = view > 0): string {
  const v = ELEMENT_VIEWS[kind][view];
  const d = `"${quote(description)}"`;
  if (kind === "style") {
    return !fromPicture
      ? `An example image in this visual style: ${d}. Subject: ${v.shot}. ${CLEAN.style}`
      : `A new image in exactly the same visual style as the reference image (same colour grade, lighting, contrast, grain and mood; style description: ${d}). Subject: ${v.shot}. ${CLEAN.style}`;
  }
  if (!fromPicture) {
    return `Reference picture of ${SUBJECT[kind]}. Description: ${d}. Shot: ${v.shot}. ${CLEAN[kind]}`;
  }
  return [
    `The exact same ${kind === "environment" ? "location" : kind === "clothing" ? "garment" : kind === "product" ? "product" : "person"} as in the reference image (description: ${d}).`,
    kind === "character" ? "Keep the face, hair, skin tone, build, age and clothes identical." : kind === "product" ? "Keep the shape, proportions, colours, materials, label text and logo identical." : kind === "clothing" ? "Keep the cut, colours, fabric, print and every detail identical." : "Keep the architecture, furniture, materials, colours and light identical.",
    `Shot: ${v.shot}.`,
    CLEAN[kind],
  ].join(" ");
}

/** Moments of the clip shown to the image model (early, middle, late), so it sees the person from more than one side. */
export const VIDEO_CHARACTER_FRAMES = [0.15, 0.5, 0.85] as const;
/** Pictures made for a character taken from a video, in order: the face first, then the rest from that picture. */
export const VIDEO_CHARACTER_VIEWS = [0, 2, 1, 3] as const;

/** The first picture of a character taken from a video: the same person as in its frames, on a clean background. */
export function buildCharacterFromVideoPrompt(description: string): string {
  return [
    `The reference images are frames from one video (what it shows: "${quote(description)}").`,
    "Make a clean reference picture of the exact same main person seen in those frames.",
    "Keep the face, hair, skin tone, build, age and clothes identical; never a different or invented person.",
    `Shot: ${ELEMENT_VIEWS.character[0].shot}.`,
    CLEAN.character,
  ].join(" ");
}

export function elementPath(userId: string, kind: ElementKind, id: string): string {
  return `${userId}/${kind}-${id}.png`;
}

/** The first image URL from the model's answer. */
export function parseElementOutput(data: unknown): { ok: true; url: string } | { ok: false; error: string } {
  const url = (data as { images?: Array<{ url?: string }> } | null)?.images?.[0]?.url;
  return typeof url === "string" && url.startsWith("https://") ? { ok: true, url } : { ok: false, error: "The image model returned no picture." };
}
