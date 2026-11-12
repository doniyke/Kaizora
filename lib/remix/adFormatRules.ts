// Ad types (§14 Advertiser / agency: "brand-consistent campaign variants"):
// the orchestration layer remixes the same product or person into a named ad
// type (UGC, DTC, testimonial, unboxing, problem → solution, before / after).
// Each type is a recipe: how it is filmed, the beats in order, its usual shape
// and length, and the voice tone. The kept product, logo and face rules are
// unchanged; the recipe only directs the new content. Pure (no server imports).

export const AD_FORMATS = ["ugc", "dtc", "testimonial", "unboxing", "problem_solution", "before_after"] as const;
export type AdFormat = (typeof AD_FORMATS)[number];

type Recipe = {
  label: string;
  /** One line for the creator and the agent. */
  summary: string;
  /** Prompt direction: how it is shot and the beats, in order. */
  direction: string;
  video: { aspectRatio: string; duration: number };
  image: { aspectRatio: string };
  /** For a voiceover or captions, if the creator adds one. */
  voiceTone: string;
};

export const AD_FORMAT_RECIPES: Record<AdFormat, Recipe> = {
  ugc: {
    label: "UGC",
    summary: "A real person filming themselves with their phone, casual and honest.",
    direction:
      "UGC ad: looks filmed by a real customer on a phone — handheld selfie framing at arm's length, slight natural camera shake, natural home or everyday light, no studio polish. Beats: a quick hook to camera in the first second, the person using or holding the product naturally, an honest reaction. Casual, authentic, unscripted feel.",
    video: { aspectRatio: "9:16", duration: 15 },
    image: { aspectRatio: "9:16" },
    voiceTone: "casual and friendly, like talking to a friend",
  },
  dtc: {
    label: "DTC",
    summary: "A polished brand ad: the product is the hero, clean and premium.",
    direction:
      "DTC brand ad: the product is the hero — clean premium look, controlled studio or styled lifestyle light, smooth deliberate camera moves, crisp detail on the product and logo. Beats: a bold hook shot, the key benefit shown in use, a final hero shot of the product with space for a call to action.",
    video: { aspectRatio: "9:16", duration: 10 },
    image: { aspectRatio: "4:5" },
    voiceTone: "confident and clear, brand voice",
  },
  testimonial: {
    label: "Testimonial",
    summary: "A happy customer talks to camera about the product.",
    direction:
      "Testimonial ad: one person seated or standing, talking to camera in a calm interview framing (medium close-up, eye level), soft natural light, the product visible in hand or beside them. Beats: they introduce the problem they had, show the product, and finish with a genuine smile. Trustworthy and warm.",
    video: { aspectRatio: "9:16", duration: 15 },
    image: { aspectRatio: "4:5" },
    voiceTone: "warm and sincere",
  },
  unboxing: {
    label: "Unboxing",
    summary: "Hands open the package and reveal the product.",
    direction:
      "Unboxing ad: top-down or close over-the-shoulder view of hands on a clean table, natural light. Beats: the closed package, hands opening it, the product revealed and lifted toward the camera, a close detail shot of the product and logo. Satisfying, tactile, unhurried.",
    video: { aspectRatio: "9:16", duration: 10 },
    image: { aspectRatio: "1:1" },
    voiceTone: "excited but natural",
  },
  problem_solution: {
    label: "Problem → Solution",
    summary: "Shows a common problem, then the product fixing it.",
    direction:
      "Problem → solution ad: Beat 1, a relatable everyday problem shown clearly (slightly muted, frustrated mood). Beat 2, the product comes in. Beat 3, the problem solved — brighter light, relief and a smile, the product clearly in view. Simple, easy to follow at phone size.",
    video: { aspectRatio: "9:16", duration: 15 },
    image: { aspectRatio: "4:5" },
    voiceTone: "empathetic, then upbeat",
  },
  before_after: {
    label: "Before / After",
    summary: "The same scene before and after using the product.",
    direction:
      "Before / after ad: the same framing, person and place shown twice — first the 'before' (duller, the problem visible), then a clear transition to the 'after' with the product's result plainly visible and the product in frame. Keep the camera position identical between the two so the difference is obvious.",
    video: { aspectRatio: "9:16", duration: 10 },
    image: { aspectRatio: "4:5" },
    voiceTone: "clear and matter-of-fact",
  },
};

export function isAdFormat(v: unknown): v is AdFormat {
  return typeof v === "string" && (AD_FORMATS as readonly string[]).includes(v);
}

/** The prompt line for a blueprint's ad type, or null. */
export function adFormatDirection(format: unknown): string | null {
  return isAdFormat(format) ? AD_FORMAT_RECIPES[format].direction : null;
}

/** Shape and length an ad type usually uses, for whatever the creator didn't set. */
export function adFormatDefaults(format: AdFormat, type: "image" | "video") {
  const r = AD_FORMAT_RECIPES[format];
  return type === "video" ? { aspectRatio: r.video.aspectRatio, duration: r.video.duration } : { aspectRatio: r.image.aspectRatio };
}

const WORDS: Array<[AdFormat, RegExp]> = [
  ["ugc", /\bugc\b|user[- ]generated|selfie[- ]style|creator[- ]style/i],
  ["dtc", /\bdtc\b|\bd2c\b|direct[- ]to[- ]consumer|brand ad|product[- ]hero/i],
  ["testimonial", /testimonial|review ad|customer review/i],
  ["unboxing", /unbox/i],
  ["problem_solution", /problem[- /→>]*(and[- ])?solution|pain[- ]point/i],
  ["before_after", /before[- /&]*(and[- ])?after/i],
];

/** Ad types named in the creator's own words, in the order they appear (a fallback when the agent didn't pass them). */
export function detectAdFormats(text: string): AdFormat[] {
  const found = WORDS.map(([f, re]) => [f, text.search(re)] as const).filter(([, at]) => at >= 0);
  return found.sort((a, b) => a[1] - b[1]).map(([f]) => f);
}

const SHORTCUT = /^(A 10-second .+? ad|Make all 6 ad types)( with| from) my characters and products$/;
const CONVERTED = /^(A 10-second .+? ad|Make all 6 ad types): /;

const SELECTED = /^Turn the selected version into .+, keeping the same people, product and message\.$/;

/**
 * What an ad-type shortcut writes. With nothing typed: the shortcut's own request, or, while
 * a result is open, that result turned into the ad type. With the creator's own request in
 * the box: that request is kept and turned into the ad type ("convert whatever I'm working
 * on to UGC": Charles, 2026-11-11 and 2026-11-12).
 */
export function adShortcutText(current: string, shortcut: string, selected = false): string {
  const own = current.trim().replace(CONVERTED, "");
  const head = shortcut.match(SHORTCUT)?.[1];
  if (selected && head && (!own || SHORTCUT.test(own) || SELECTED.test(own))) {
    const what = head.startsWith("Make all") ? "all 6 ad types" : `${/^A 10-second (?:[AEIO]|Un)/.test(head) ? "an" : "a"} ${head.replace(/^A 10-second /, "")}`;
    return `Turn the selected version into ${what}, keeping the same people, product and message.`;
  }
  if (!own || !head || SHORTCUT.test(own) || SELECTED.test(own)) return shortcut;
  return `${head}: ${own}`;
}

/** "UGC" for a card or a version name. */
export function adFormatLabel(format: AdFormat): string {
  return AD_FORMAT_RECIPES[format].label;
}

export const AD_FORMAT_NOTE =
  "Ad types direct how it's filmed and the beats; headlines and ad copy aren't drawn into the picture — add captions or a voiceover.";
