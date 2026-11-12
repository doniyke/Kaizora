// Character and outfit sheets (Charles 2026-11-12: "Character sheets are supposed
// to show multiple angles of the same character ... The character is supposed to
// be wearing the generated outfit as well ... then you can dictate which character
// and what they're supposed to be wearing. Creators will use the same character for
// many different projects wearing different clothing.").
// A sheet is one picture with every view of a character (or an outfit), made from
// its angle pictures. A character's sheet can show them in a chosen outfit; that
// sheet then decides their clothes in every version. Pure (no server imports).

export const SHEET_KINDS = ["character", "clothing"] as const;
export type SheetKind = (typeof SHEET_KINDS)[number];
export const SHEET_ASPECT = "2:3";
export const SHEET_RESOLUTION = "2K";
/** Most angle pictures (and outfit pictures) shown to the image model for one sheet. */
export const SHEET_MAX_ANGLES = 4;
export const SHEET_MAX_OUTFIT_PICTURES = 3;

export type SheetDna = { name?: string; sheet?: boolean; wears?: string | null; subject?: string };

type Ref = { id: string; role: string; position: number; media?: string; media_type?: string; dna?: unknown };
type Media = { media?: string; media_type?: string; dna?: unknown };
const mediaOf = (r: Media) => r.media ?? r.media_type ?? "image";
const dnaOf = (r: Media) => (r.dna && typeof r.dna === "object" ? (r.dna as SheetDna) : {});
export const nameKey = (name: string | null | undefined) => (name ?? "").trim().toLowerCase();
export const isSheet = (r: Media) => mediaOf(r) === "image" && dnaOf(r).sheet === true;

/** The pictures of one named element in this ad (sheet excluded), in order. */
export function anglesOf<R extends Ref>(refs: readonly R[], role: string, name: string): R[] {
  const key = nameKey(name);
  return refs
    .filter((r) => r.role === role && mediaOf(r) === "image" && !isSheet(r) && nameKey(dnaOf(r).name) === key)
    .sort((a, b) => a.position - b.position);
}

/** The sheet of one named element in this ad, if it has one. */
export function sheetOf<R extends Ref>(refs: readonly R[], role: string, name: string): R | null {
  const key = nameKey(name);
  return refs.find((r) => r.role === role && isSheet(r) && nameKey(dnaOf(r).name) === key) ?? null;
}

/**
 * What the video/image model is given. An element with a sheet sends the sheet
 * plus its first picture (the face, or the outfit's front) instead of every
 * angle; an outfit a character's sheet already wears isn't sent again. So a
 * character costs 1 or 2 of the 9 pictures a video can take, not 4 or 5 (a sheet in an outfit goes alone).
 */
export function modelReferences<R extends Ref>(refs: readonly R[]): R[] {
  const drop = new Set<string>();
  for (const sheet of refs.filter(isSheet)) {
    const name = dnaOf(sheet).name ?? "";
    const wears = dnaOf(sheet).wears;
    // A sheet in an outfit goes alone: the angle pictures show the old clothes, and the model mixed them in testing.
    anglesOf(refs, sheet.role, name).slice(wears ? 0 : 1).forEach((r) => drop.add(r.id));
    if (sheet.role === "character" && wears) {
      refs.filter((r) => r.role === "clothing" && nameKey(dnaOf(r).name) === nameKey(wears)).forEach((r) => drop.add(r.id));
    }
  }
  return refs.filter((r) => !drop.has(r.id));
}

const quote = (s: string) => s.replace(/\s+/g, " ").replace(/"/g, "'").trim().slice(0, 80);

/**
 * The prompt for a sheet drawn from the element's own pictures (images 1..n).
 */
export function buildSheetPrompt(kind: SheetKind, name: string, angleCount: number): string {
  const own = angleCount > 1 ? `images 1 to ${angleCount}` : "image 1";
  if (kind === "clothing") {
    return [
      `A professional outfit reference sheet for the outfit "${quote(name)}", made from ${own} (the same outfit).`,
      "Layout on one dark charcoal page with thin gold dividers: a large front view of the complete outfit on an invisible mannequin on the left;",
      "on the right, a back view, a side view, and two close-ups of the fabric, stitching and any print or logo.",
      `Small clean uppercase labels under each panel: FRONT, BACK, SIDE, DETAIL, DETAIL, and the name "${quote(name).toUpperCase()}" at the top.`,
      "Every garment, colour, print and logo exactly as in the pictures; no person, no face; photorealistic, soft even studio light.",
    ].join(" ");
  }
  return [
    `A professional character reference sheet for "${quote(name)}", made from ${own} (the same person).`,
    "Keep the face, hair, skin tone, age and build exactly the same in every panel; never a different person.",
    "They wear the same clothes as in the pictures in every panel.",
    "Layout on one dark charcoal page with thin gold dividers: a large head-and-shoulders portrait on the upper left;",
    "on the upper right three small head shots labelled FRONT, 3/4 VIEW and PROFILE; on the lower right a full-body standing shot facing the camera with the shoes visible;",
    "on the lower left a back view, full body.",
    `The name "${quote(name).toUpperCase()}" in small clean uppercase letters on the page; no other text.`,
    "Photorealistic, soft cinematic studio light, sharp focus.",
  ].join(" ");
}

/**
 * A character in an outfit: their own sheet (image 1) edited, only the clothes
 * changed. Redrawing a sheet from the angles changed the face in testing; an
 * edit of the sheet keeps it.
 */
export function buildDressSheetPrompt(outfitCount: number): string {
  const outfit = outfitCount > 1 ? `images 2 to ${outfitCount + 1}` : "image 2";
  return [
    "Image 1 is a character reference sheet. Keep it exactly as it is: the same person in every panel with an identical face, hair, skin tone, age and build, and the same layout, poses, framing, background, dividers and labels.",
    `Change only their clothes: in every panel they wear the outfit shown in ${outfit}, every garment, colour, print and logo exactly as shown, with shoes that suit it.`,
    `Take only the clothes from ${outfit}; never the face, hair or body of any person or mannequin in ${outfitCount > 1 ? "them" : "it"}.`,
  ].join(" ");
}

/** What the agent and the prompt read about a sheet. */
export function sheetDna(kind: SheetKind, name: string, wears: string | null): SheetDna {
  return {
    name,
    sheet: true,
    ...(wears ? { wears } : {}),
    subject: kind === "clothing"
      ? `Outfit sheet of ${name}: front, back, side and details of the same outfit`
      : `Character sheet of ${name}${wears ? ` wearing ${wears}` : ""}: portrait, front, three-quarter, profile, full body and back view of the same person`,
  };
}
