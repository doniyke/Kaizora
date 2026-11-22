// Brand media the pages use, with whether each has been made yet (a page never asks for a file that isn't
// there). Pure.

/**
 * The fire phoenix over the landing page's prompt (Charles 2026-11-21: "The fire phoenix in this thumbnail
 * is what I was referring to as the icon animation. It would need to be high resolution and HD"). A looping
 * HD clip of a phoenix made of fire on pure black, shown in screen blend so the black falls away and only
 * the fire is left on the stage. Made by scripts/generate-phoenix.mts, which sets `ready`.
 */
export const PHOENIX_FIRE = {
  ready: false,
  video: "/brand/phoenix-fire.mp4",
  poster: "/brand/phoenix-fire.jpg",
} as const;
