// Trying the studio before signing up (Davis 2026-11-21: "just do something good with all the sample
// pages he gave, the goal is to get people in, they try things out on the home screen before sign in or
// sign up"). WonderClip, Higgsfield and OpenArt all start a visitor from a ready example: one click fills
// the box with a complete idea they can change. On the landing page each ad type does that here (the
// studio's own cards ask for "my characters and products", which a visitor doesn't have yet), and the
// box says what it would cost against their free credits before they press Generate. Pure.

import { AD_FORMATS, AD_FORMAT_RECIPES, adFormatLabel, type AdFormat } from "./remix/adFormatRules.ts";

export type LandingIdea = { format: AdFormat; prompt: string; duration: number; aspectRatio: string };

/** What happens in each example (the length and the ad type are put in front from the type's recipe). */
const SCENES: Record<AdFormat, string> = {
  ugc: 'a woman in her late 20s films herself at arm\'s length in a bright bathroom, holds up a vitamin C face serum and says, "Okay, two weeks of this and my skin finally looks awake." Handheld phone look, natural window light, an honest smile, and the bottle close to the camera at the end.',
  dtc: "a matte black wireless earbuds case on a stone surface clicks open in slow motion, the earbuds lift out, a runner puts one in and the city noise falls away. Clean premium light, crisp detail on the logo, and space at the end for the brand line.",
  testimonial:
    'a man in his 40s sits by his kitchen window and tells the camera how a coffee subscription replaced his café run: "Fresh beans at my door every week, and it honestly tastes better." Warm morning light, the bag of coffee beside him, a genuine smile at the end.',
  unboxing:
    "top-down view of hands on a light wooden table opening a pastel box, tissue paper folded back, a pair of white running shoes lifted toward the camera, then a close-up of the logo on the heel. Soft daylight, satisfying and unhurried.",
  problem_solution:
    "a tired student slumps over a messy desk at night under a dim, flickering lamp, then switches on a sleek LED desk lamp: the desk glows warm and clear and she gets back to work smiling. A close-up of the lamp's touch dial at the end.",
  before_after:
    "a car door, dusty and dull, gets one pass of a cleaning spray and a microfiber cloth, leaving a mirror shine where it wiped. Bright outdoor light, the bottle held up next to the shine at the end.",
};

/** The ready example for an ad type: its recipe's length and shape, a complete scene to change. */
export function landingIdea(format: AdFormat): LandingIdea {
  const { duration, aspectRatio } = AD_FORMAT_RECIPES[format].video;
  return { format, duration, aspectRatio, prompt: `A ${duration}-second ${adFormatLabel(format)} ad: ${SCENES[format]}` };
}

const SHORTCUT = /^A 10-second (.+?) ad with my characters and products$/;

/** The example behind an ad-type card's shortcut ("A 10-second UGC ad with my characters and products"), or null. */
export function landingIdeaFor(shortcut: string): LandingIdea | null {
  const label = SHORTCUT.exec(shortcut)?.[1];
  const format = label ? AD_FORMATS.find((f) => adFormatLabel(f) === label) : undefined;
  return format ? landingIdea(format) : null;
}

type Prices = Record<string, { video10s: number; image: number } | undefined>;

/**
 * About what the box would cost as set (a video of the chosen length, 10 s on Auto; an image), on the
 * chosen quality, or null before the prices are in. An estimate: the agent says the price as it starts.
 */
export function roughCredits(prices: Prices | null, quality: string, prefs: { type?: "image" | "video"; duration?: number }): { credits: number; seconds: number | null } | null {
  const tier = prices?.[quality];
  if (!tier) return null;
  if (prefs.type === "image") return { credits: Math.max(0, Math.round(tier.image)), seconds: null };
  const seconds = prefs.duration && prefs.duration > 0 ? prefs.duration : 10;
  return { credits: Math.max(0, Math.round((tier.video10s / 10) * seconds)), seconds };
}
