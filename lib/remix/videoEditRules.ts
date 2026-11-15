// Absolute consistency for video remixes: when the creator remixes a video,
// the ORIGINAL video is edited (Kling 4.0 Video Edit) and only the requested
// changes are made; every other frame, movement, person, object, camera move
// and timing stays the original's. A new video is generated only when there is
// no source video to edit. Pure.

import { SPEECH_LABEL, SUBJECT_ELEMENTS } from "./checkRules.ts";
import { autoVideoLength } from "./autoOutput.ts";
import { isSheet, nameKey } from "./sheetRules.ts";

export const VIDEO_EDIT_ENDPOINT = "kling/v4/video-to-video/edit";
/** The edit model's limits on the source clip. */
export const EDIT_MIN_SECONDS = 3;
export const EDIT_MAX_SECONDS = 30;
/** Edits always run at 1080p (faces and details stay sharp); the creator's credit price is unchanged. */
export const EDIT_RESOLUTION = "1080p" as const;
/** Characters/objects the edit model takes as elements. */
export const EDIT_MAX_ELEMENTS = 7;
/** fal price per second at 720p / 1080p; billed on input plus output (at least 2× the output). */
// fal's page says $0.094 (720p) and $0.141 (1080p); fal's invoice for the 1080p edits on 2026-11-12 shows
// $0.157 per billed second (21.55 s → $3.38 for a 10.8 s clip). The 720p rate is the page's until an invoice shows otherwise.
export const EDIT_USD_PER_SECOND = { "720p": 0.094, "1080p": 0.157 } as const;

// fal-ai/wan/v2.7/edit-video — read 2026-11-14 on fal.ai: prompt, video_url (MP4/MOV, 2–10 s,
// ≤100 MB), reference_image_url (one picture), resolution 720p/1080p, duration 0 = the clip's,
// audio_setting auto|origin, seed. "$0.1 for 720p and $0.15 for 1080p per second of output video"
// (output only, unlike Kling, which bills the clip in and the clip out).
export const WAN_EDIT_ENDPOINT = "fal-ai/wan/v2.7/edit-video";
export const WAN_EDIT_MAX_SECONDS = 10;
export const WAN_EDIT_USD_PER_SECOND = 0.1;

/** Edits are 1080p on Premium only (sharper faces, +50% provider cost); Budget and Standard edit at 720p. */
export function editResolutionFor(quality: string | null | undefined): "720p" | "1080p" {
  return quality === "budget" || quality === "standard" ? "720p" : "1080p";
}

export type EditModel = "wan" | "kling";

/**
 * Which model edits the clip, best first (Charles 2026-11-13: "Budget - WAN, Standard - Kling,
 * Premium - Seedance"; Seedance doesn't edit a clip, so Premium edits on Kling at 1080p).
 * Wan 2.7 takes one picture and clips up to 10 s; anything more stays on Kling (at 720p on Budget).
 * Kling is the backup when Wan fails (a failed request isn't billed).
 */
export function editModelsFor(quality: string | null | undefined, plan: Pick<EditPlan, "seconds" | "elements" | "imageUrls" | "subjects">): EditModel[] {
  // One person (or product) fits Wan's one picture, even with a sheet and several photos of them
  // (live test 2026-11-14: a character with a sheet went to Kling on Budget, billed like Standard).
  // A clip over 10 s has its first 10 s edited (wanEditSeconds), and a place or style photo next to
  // the person is left out and said so (budgetEditNote): Budget stays on Wan (Charles 2026-11-14:
  // "Budget is still using Kling when the video is sent with the image").
  const wanFits = plan.seconds <= EDIT_MAX_SECONDS && (plan.subjects ?? plan.elements.length) <= 1;
  return quality === "budget" && wanFits ? ["wan", "kling"] : ["kling"];
}

/**
 * How long a Wan edit is: ONE request of the clip's length, at most 10 s, sent as an explicit
 * duration (Charles 2026-11-14: without it Wan made 5 s; and splitting a longer clip into parts
 * meant several requests on fal, one after the other: "Did you set it up that way?").
 */
export function wanEditSeconds(seconds: number): number {
  return Math.max(2, Math.min(WAN_EDIT_MAX_SECONDS, Math.round(seconds)));
}

/**
 * What the creator is told about a Budget edit, in plain words (no model names: those can change),
 * or null when there's nothing to say. Never silent about a picture left out or a different model.
 */
export function budgetEditNote(
  quality: string | null | undefined,
  plan: Pick<EditPlan, "seconds" | "subjects" | "elements" | "imageUrls">,
  outcome: { usedWan: boolean; wanFailed: boolean },
): string | null {
  if (quality !== "budget") return null;
  const subjects = plan.subjects ?? plan.elements.length;
  const notes: string[] = [];
  if (outcome.usedWan) {
    const unused = subjects >= 1 ? plan.imageUrls.length : Math.max(0, plan.imageUrls.length - 1);
    if (unused > 0) notes.push(`Budget edits use one picture: ${unused === 1 ? "your place or style photo was" : `${unused} place or style photos were`} not used. Choose Standard to use them too.`);
    if (plan.seconds > WAN_EDIT_MAX_SECONDS + 0.5) {
      notes.push(`Budget edits up to ${WAN_EDIT_MAX_SECONDS} s: the first ${WAN_EDIT_MAX_SECONDS} s of your ${Math.round(plan.seconds)} s clip were edited. Choose Standard for the whole clip.`);
    }
  } else if (subjects > 1) {
    notes.push(`This edit has ${subjects} people or products and Budget edits take one picture, so the Standard edit made it, at no extra charge.`);
  } else if (outcome.wanFailed) {
    notes.push("The Budget edit couldn't handle this clip, so the Standard edit made it, at no extra charge.");
  }
  return notes.length ? notes.join(" ") : null;
}

/**
 * The Kling edit prompt in Wan's words: Wan has no @ names, just the video and one reference
 * picture. Place and style photos aren't sent to Wan, so their lines are left out of its prompt,
 * unless that photo IS the one picture (no person or product in the edit).
 */
export function wanEditPrompt(plan: Pick<EditPlan, "prompt" | "people"> & { elements?: string[] }): string {
  const subject = plan.people.length ? "the person in the reference image" : "the item in the reference image";
  const prompt = plan.elements?.length ? plan.prompt.replace(/;?\s*@Image\d+ shows the [^;.]*/g, "") : plan.prompt.replace(/@Image1\b/g, "the reference image");
  return prompt.replace(/@Video1/g, "the video").replace(/@Element1/g, subject).replace(/@(Element|Image)\d+/g, "the reference image").replace(/\.\s*\./g, ".");
}

/** Provider cost of a Wan edit: output seconds only. */
export function wanEditCostUsd(seconds: number): number {
  return Math.round(seconds * WAN_EDIT_USD_PER_SECOND * 10000) / 10000;
}

type Ref = { id?: string; role: string; media: string; position: number; url: string; durationSeconds?: number | null; dna?: unknown };

const dnaOf = (r: Ref) => (r.dna && typeof r.dna === "object" ? (r.dna as { name?: unknown; sheet?: unknown }) : {});
const isSheetRef = (r: Ref) => dnaOf(r).sheet === true;
/** One person or product, however many pictures of it there are (its sheet and its photos share a name). */
const subjectKey = (r: Ref) => {
  const name = typeof dnaOf(r).name === "string" ? (dnaOf(r).name as string).trim().toLowerCase() : "";
  return name ? `${r.role}:${name}` : r.url;
};

/** Roles whose photo becomes an element (a character or object put INTO the video). */
const ELEMENT_ROLES = new Set(["character", "product", "clothing", "other"]);

/** The video lengths a creator can ask for (blueprintRules.ts VIDEO_DURATIONS). */
const LENGTHS = [5, 10, 15, 20, 25, 30] as const;

/**
 * The clip to edit: the first video reference, when it fits the edit model.
 * An edit is exactly as long as its clip, so when a clearly longer video is
 * asked for (a 10 s ad from a 5 s clip: Charles, 2026-11-11) there is nothing
 * to edit: a new video of the asked length is made, with the clip as a reference.
 * An edit also keeps the clip's own sound, so a plan with lines to speak is made
 * new too: the ad gets its own voice, not the reference's audio (Charles, 2026-11-11).
 */
export function editSource<R extends Ref>(
  refs: readonly R[],
  wantedSeconds?: number | null,
  speaks = false,
  /** The creator's choice: "original" keeps the clip's sound (an edit), "new" has sound made (a new video). */
  sound?: "original" | "new" | null,
): R | null {
  if (sound === "new") return null;
  if (speaks && sound !== "original") return null;
  const video = [...refs].sort((a, b) => a.position - b.position).find((r) => r.media === "video");
  if (!video) return null;
  const seconds = video.durationSeconds ?? 0;
  if (seconds < EDIT_MIN_SECONDS) return null;
  const holds = autoVideoLength(seconds, LENGTHS);
  if (wantedSeconds && holds && wantedSeconds > holds) return null;
  return video;
}

/**
 * The creator's clip is shorter than the video asked for (Charles 2026-11-12: "Build a video directly
 * from the reference video, which it did very well at first, and be able to switch over to elements
 * when needed while keeping utmost consistency"): the clip is edited for its own length, then the rest
 * is made from the elements, starting from the edit's last frame. Not for a speaking video (the voice
 * would not match the clip's mouth) or when new sound was asked for. `rest` is a length the models make
 * (5, 10, 15…); the joined video is cut to the length asked for.
 */
export function extendPlan<R extends Ref>(
  refs: readonly R[],
  wantedSeconds: number | null | undefined,
  speaks: boolean,
  sound?: "original" | "new" | null,
): { clip: R; rest: number } | null {
  if (!wantedSeconds || speaks || sound === "new") return null;
  const video = [...refs].sort((a, b) => a.position - b.position).find((r) => r.media === "video");
  const seconds = video?.durationSeconds ?? 0;
  if (!video || seconds < EDIT_MIN_SECONDS || seconds >= wantedSeconds) return null;
  const missing = wantedSeconds - seconds;
  if (missing < 1.5) return null;
  return { clip: video, rest: Math.min(15, Math.ceil(missing / 5) * 5) };
}

/** What the part made from the elements is told, on top of the brief. */
export const CONTINUATION_NOTE =
  "This clip continues a video: the reference marked as the last frame of the previous clip is exactly where it starts. Same person, face, clothes, products, place, light and colour grade; no cut, no change of look.";

/** The nearest offered aspect ratio for a picture size. */
export function aspectOf(width: number, height: number): string {
  const options: Array<[string, number]> = [["16:9", 16 / 9], ["4:3", 4 / 3], ["1:1", 1], ["3:4", 3 / 4], ["9:16", 9 / 16]];
  const r = width / Math.max(1, height);
  return options.reduce((best, o) => (Math.abs(o[1] - r) < Math.abs(best[1] - r) ? o : best))[0];
}

/** True when the plan has lines for someone to say (written by the agent or the creator). */
export function hasSpokenLines(texts: ReadonlyArray<{ label: string; content: string }> | null | undefined): boolean {
  return (texts ?? []).some((t) => t.label === SPEECH_LABEL && t.content.trim().length > 0);
}

export type EditPlan = {
  prompt: string;
  /** Photos of what to put in (people, products, outfits), as elements. */
  elements: string[];
  /** Which of those elements are people (they also get a face close-up). */
  people: string[];
  /** How many different people or products those elements are (a sheet and photos of one person are one). */
  subjects?: number;
  /** The one picture for a model that takes one (Wan): the lead subject's photo, never its sheet. */
  leadImage?: string | null;
  /** Which references those are, so the result can show the pictures it used. */
  leadId?: string | null;
  elementIds?: string[];
  imageIds?: string[];
  /** Only the person changes: people are sent as their face alone, so the clip's clothes stay. */
  faceOnly?: boolean;
  /** Style or place photos, as plain references. */
  imageUrls: string[];
  /** How long the result is: the source's length, at most the plan's length. */
  seconds: number;
  resolution: "720p" | "1080p";
};

const sentence = (s: string) => {
  const t = s.trim().replace(/\s+/g, " ");
  return t ? (/[.!?]$/.test(t) ? t : `${t}.`) : "";
};

/** The picture model that dresses the character (the same one that makes element pictures). */
export const DRESS_MODEL = "fal-ai/nano-banana-pro/edit";

/**
 * A character and an outfit, given to the edit model as two elements, came out as the clip's own
 * person in the outfit: the character's face was lost (live tests 2026-11-12, three tries). So one
 * picture of the character wearing the outfit is made first and goes in as a single element.
 */
export function dressSource<R extends Ref>(refs: readonly R[]): { character: R; outfits: R[] } | null {
  const images = refs.filter((r) => r.media === "image").sort((a, b) => a.position - b.position);
  const character = images.find((r) => r.role === "character");
  const outfits = images.filter((r) => r.role === "clothing");
  return character && outfits.length ? { character, outfits } : null;
}

/**
 * Only the person changes in an edit: the character, in the clothes the clip's person wears, made first
 * as one picture (image 1 the character, image 2 a frame of the clip). Sending just their face still let
 * their photo's clothes through (live test 2026-11-12: a yellow hood became a yellow hoodie).
 */
export function keepClipClothesPrompt(): string {
  return [
    "Image 1 is the person. Show this exact same person, with an identical face, hair, skin tone, age and build,",
    "wearing exactly the clothes worn by the main person in image 2 (a frame from a video): the same garments, colours, prints, logos and fit.",
    "Take only the clothes from image 2, never that person's face or hair; nothing of image 1's clothes.",
    "Full body, standing, facing the camera, the face clearly visible and sharp, plain light grey studio background, soft even light.",
  ].join(" ");
}

/**
 * A NEW video (not an edit) with outfit photos: the person who wears them, as one picture made first,
 * so every video wears the outfit the same way (with many photos at once the video model sometimes
 * dropped the outfit). The person is the character photo, or else the main person in the first clip.
 */
export function dressCast<R extends Ref>(refs: readonly R[]): { person: R | null; clip: R | null; outfits: R[] } | null {
  const images = refs.filter((r) => r.media === "image").sort((a, b) => a.position - b.position);
  const outfits = images.filter((r) => r.role === "clothing");
  if (!outfits.length) return null;
  const person = images.find((r) => r.role === "character" && !isSheet(r)) ?? null;
  const clip = person ? null : refs.filter((r) => r.media === "video").sort((a, b) => a.position - b.position)[0] ?? null;
  return person || clip ? { person, clip, outfits } : null;
}

/** The references a new video is made from once the person is dressed: the dressed picture in place of the person and the outfits. */
export function withDressedPerson<R extends Ref & { id: string; dna?: unknown }>(refs: readonly R[], cast: { person: R | null; outfits: R[] }, dressedUrl: string): R[] {
  // The photo now shows the new clothes: its old description (which names the old clothes) is dropped, the identity kept.
  const identity = (cast.person?.dna as { name?: string; identity?: unknown } | null | undefined) ?? null;
  const dna = { ...(identity?.name ? { name: identity.name } : {}), ...(identity?.identity ? { identity: identity.identity } : {}), dressed_in_outfit: true };
  const dressed = cast.person ? { ...cast.person, url: dressedUrl, dna } : { ...cast.outfits[0], id: `${cast.outfits[0].id}-dressed`, role: "character", url: dressedUrl, dna };
  // Their sheet showed the old clothes: the dressed picture replaces it too.
  const oldSheet = (r: R) => !!cast.person && isSheet(r) && r.role === cast.person.role && nameKey((r.dna as { name?: string } | null)?.name) === nameKey(identity?.name);
  return [...refs.filter((r) => r !== cast.person && !cast.outfits.includes(r) && !oldSheet(r)), dressed].sort((a, b) => a.position - b.position);
}

export function dressPrompt(outfitCount: number, fromFrame = false): string {
  const outfit = outfitCount > 1 ? `images 2 to ${outfitCount + 1}` : "image 2";
  return [
    fromFrame
      ? "Image 1 is a frame from a video: the person is the main person in it. Show this exact same person, with an identical face, hair, skin tone, age and build,"
      : "Image 1 is the person. Show this exact same person, with an identical face, hair, skin tone, age and build,",
    `wearing the garments from ${outfit}. Take only the garments from ${outfit}:`,
    "ignore any person, model or mannequin shown wearing them.",
    "Full body, standing, facing the camera, the face clearly visible and sharp, plain light grey studio background, soft even light.",
  ].join(" ");
}

/**
 * What the edit model is told: change only what was asked, keep the rest of
 * @Video1 identical. Each photo is named so the instruction can point at it.
 */
/**
 * The request asks for different clothes (Charles 2026-11-12: "I asked the agent to change the
 * character but it changed the character and clothing"): an outfit to change, or words like
 * "change her jacket", "wearing a red dress", "new outfit". "Keep her clothes" is not a change.
 */
export function asksForNewClothes(instruction: string, change: Record<string, string> = {}): boolean {
  if (Object.entries(change).some(([k, v]) => /cloth|outfit|wardrobe|costume/i.test(k) && v.trim())) return true;
  const t = instruction.replace(/\b(keep|same|original|own|unchanged|identical)\b[^.;,]{0,40}\b(cloth\w*|outfit|wardrobe|jacket|shirt|uniform)\b/gi, " ");
  return /\b(change|swap|replace|switch|new|different|another)\b[^.;,]{0,30}\b(cloth\w*|outfit|wardrobe|costume|jacket|shirt|top|dress|uniform|hoodie|t-shirt)\b|\b(wearing|wears|dressed in|put (?:her|him|them) in)\b/i.test(t);
}

export function buildEditPlan(
  input: { instruction: string; change: Record<string, string>; keep: string[]; output: { duration: number; resolution: string; quality?: string } },
  refs: readonly Ref[],
  source: Ref,
  /** The character's photo already shows them in the outfit (dressPrompt): they are put in as they are. */
  dressed = false,
): EditPlan {
  const images = refs.filter((r) => r.media === "image").sort((a, b) => a.position - b.position);
  const elementRefs = images.filter((r) => ELEMENT_ROLES.has(r.role)).slice(0, EDIT_MAX_ELEMENTS);
  const imageRefs = images.filter((r) => !elementRefs.includes(r));
  const lead = elementRefs.findIndex((r) => r.role === "character");
  const outfit = elementRefs.some((r) => r.role === "clothing");
  // Only the person changes: the character is given as a face, and the clip's clothes stay.
  const faceOnly = lead >= 0 && !outfit && !dressed && !asksForNewClothes(input.instruction, input.change);
  const named = [
    // An outfit photo gives the garments only: the person in the video wears them (Charles 2026-11-12).
    ...elementRefs.map((r, i) =>
      r.role === "clothing"
        ? lead >= 0
          ? `@Element${i + 1} is the outfit: put only its garments on @Element${lead + 1}, who keeps the face, hair and body of @Element${lead + 1}, and ignore anyone shown wearing it in the photo`
          : `@Element${i + 1} is the outfit: put only its garments on the person already in @Video1, keeping that person's own face, hair and body, and ignore anyone shown wearing it in the photo`
        : r.role === "character" && dressed
          ? `@Element${i + 1} is the character: replace the main person in @Video1 with @Element${i + 1} (the same face, hair and skin as @Element${i + 1}), wearing exactly the clothes @Element${i + 1} wears in the photo`
        : r.role === "character" && outfit
          // Named as a replacement: with an outfit beside it, "the character to use" left the clip's own person in (live test 2026-11-12).
          ? `@Element${i + 1} is the character: replace the main person in @Video1 with @Element${i + 1} (the same face, hair and skin as @Element${i + 1})`
        : r.role === "character" && faceOnly
          ? `@Element${i + 1} is the new person: replace only the face, hair, skin and body of the main person in @Video1 with @Element${i + 1}; they keep wearing exactly the clothes from @Video1, every garment, colour, print and logo unchanged`
          : `@Element${i + 1} is the ${r.role === "other" ? "subject" : r.role} to use`,
    ),
    ...imageRefs.map((r, i) => `@Image${i + 1} shows the ${r.role === "environment" ? "place" : r.role} to match`),
  ];
  const changes = Object.entries(input.change)
    .filter(([, v]) => v.trim())
    .map(([k, v]) => `${k.replace(/_/g, " ")}: ${v.trim()}`);
  const keep = [...new Set([...input.keep.map((k) => k.replace(/_/g, " ")), ...(faceOnly ? ["clothing"] : [])])];
  const prompt = [
    "Edit @Video1.",
    sentence(input.instruction) || "Apply the changes below.",
    changes.length ? `Change only: ${changes.join("; ")}.` : "",
    named.length ? `${named.join("; ")}.` : "",
    `Keep everything else in @Video1 exactly identical: every person, face, body, pose and movement not being changed, the timing, camera framing and movement, background, objects, lighting and colours${keep.length ? `, and especially the ${keep.join(", ")}` : ""}.`,
    // Hands and held objects are where edits smear (live tests, 2026-11-05: motion rated 75).
    "Keep hands, fingers and anything held sharp and solid in every frame: no warping, smearing, extra fingers or objects disappearing.",
  ]
    .filter(Boolean)
    .join(" ");
  const sourceSeconds = Math.min(source.durationSeconds ?? input.output.duration, EDIT_MAX_SECONDS);
  // The person or product; with neither, the place or style photo is Wan's one picture.
  const leadRef = elementRefs.find((r) => !isSheetRef(r)) ?? elementRefs[0] ?? imageRefs[0] ?? null;
  return {
    prompt,
    elements: elementRefs.map((r) => r.url),
    people: elementRefs.filter((r) => r.role === "character").map((r) => r.url),
    subjects: new Set(elementRefs.map(subjectKey)).size,
    leadImage: leadRef?.url ?? null,
    leadId: leadRef?.id ?? null,
    elementIds: elementRefs.map((r) => r.id).filter((id): id is string => Boolean(id)),
    imageIds: imageRefs.map((r) => r.id).filter((id): id is string => Boolean(id)),
    faceOnly,
    imageUrls: imageRefs.map((r) => r.url),
    seconds: Math.max(EDIT_MIN_SECONDS, Math.min(sourceSeconds, input.output.duration || sourceSeconds)),
    // 1080p on Premium: at 720p faces came out slightly smoothed (rated "minor", 90; approved
    // 2026-11-05: +50% provider cost). Budget and Standard edit at 720p to cut that cost.
    resolution: editResolutionFor(input.output.quality),
  };
}

/**
 * What an edit is retried for: only the people and products put in. The edit
 * model redraws the whole frame, so small scene drift (a slightly lighter
 * street) comes back the same on every try: retrying it only costs money
 * (live test, 2026-11-05: two retries, no better).
 */
export function editRetryElements(weak: readonly string[]): string[] {
  return weak.filter((w) => (SUBJECT_ELEMENTS as readonly string[]).includes(w));
}

/** Provider cost estimate (input + output, at least 2× the output). */
export function editCostUsd(seconds: number, resolution: "720p" | "1080p"): number {
  return Math.round(seconds * 2 * EDIT_USD_PER_SECOND[resolution] * 10000) / 10000;
}

/** About how many minutes the clip edit takes, so a long edit is not taken for a stuck one. */
export function expectedEditMinutes(seconds: number): number {
  return Math.max(2, Math.round(1.5 + 0.38 * Math.max(0, seconds)));
}

/**
 * Budget's Wan is far slower on fal (Charles: 13 min for a 10 s clip edit in two parts on 2026-11-14,
 * 14 min for a 10 s video on 2026-11-15), so a long wait is not taken for a stuck one.
 */
export function expectedBudgetMinutes(seconds: number): number {
  return Math.max(5, Math.round(1.4 * Math.max(0, seconds)));
}

/** What the progress card says while a clip is edited. */
export function editingDetail(seconds: number, quality?: string | null): string {
  const minutes = quality === "budget" ? expectedBudgetMinutes(seconds) : expectedEditMinutes(seconds);
  return `Editing every frame of your ${Math.round(seconds)} s clip: usually about ${minutes} min`;
}

/** What the progress card says while a Budget video is made from the references. */
export function budgetMakingDetail(seconds: number): string {
  return `Making your ${Math.round(seconds)} s video on Budget: usually about ${expectedBudgetMinutes(seconds)} min`;
}
