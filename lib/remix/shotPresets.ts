// Named shot controls (camera move, shot size, angle, lens, lighting), as
// leading cinematic tools offer them. Each choice is written into the plan's
// existing "camera" and "lighting" changes as precise film language, which the
// prompt builder and the director already use. The vocabulary is what the
// models are documented to follow (fal's Seedance 2.0 guide: dolly, pan, tilt,
// crane, push-in, arc, tracking, handheld, locked-off, aerial). Pure.

export type ShotOption = { id: string; label: string; text: string };

/** Video only: one clear move per clip works best. */
export const CAMERA_MOVES: readonly ShotOption[] = [
  { id: "static", label: "Locked-off (no movement)", text: "locked-off static camera" },
  { id: "push_in", label: "Slow push-in", text: "slow push-in toward the subject" },
  { id: "pull_out", label: "Pull back", text: "slow dolly pull-back revealing the scene" },
  { id: "truck", label: "Side dolly (truck)", text: "smooth lateral dolly move alongside the subject" },
  { id: "pan", label: "Pan", text: "slow horizontal pan" },
  { id: "tilt_up", label: "Tilt up", text: "slow tilt up from detail to full subject" },
  { id: "orbit", label: "Orbit (arc)", text: "smooth arc orbiting around the subject" },
  { id: "crane_up", label: "Crane up", text: "crane up rising above the subject" },
  { id: "crane_down", label: "Crane down", text: "crane down descending to eye level" },
  { id: "tracking", label: "Tracking follow", text: "tracking shot following the subject at the same pace" },
  { id: "handheld", label: "Handheld", text: "handheld follow camera with natural micro-shake" },
  { id: "aerial", label: "Aerial drone", text: "aerial drone shot gliding over the scene" },
  { id: "fpv", label: "FPV fly-through", text: "fast FPV drone fly-through" },
  { id: "crash_zoom", label: "Crash zoom", text: "sudden crash zoom onto the subject" },
  { id: "dolly_zoom", label: "Dolly zoom (vertigo)", text: "dolly zoom with the background stretching behind the subject" },
];

export const SHOT_SIZES: readonly ShotOption[] = [
  { id: "extreme_close", label: "Extreme close-up", text: "extreme close-up" },
  { id: "close", label: "Close-up", text: "close-up" },
  { id: "medium_close", label: "Medium close-up", text: "medium close-up" },
  { id: "medium", label: "Medium shot", text: "medium shot" },
  { id: "full", label: "Full body", text: "full-body shot" },
  { id: "wide", label: "Wide shot", text: "wide establishing shot" },
  { id: "macro", label: "Macro detail", text: "macro detail shot" },
];

export const CAMERA_ANGLES: readonly ShotOption[] = [
  { id: "eye", label: "Eye level", text: "eye-level angle" },
  { id: "low", label: "Low angle", text: "low angle looking up" },
  { id: "high", label: "High angle", text: "high angle looking down" },
  { id: "overhead", label: "Overhead (top-down)", text: "overhead top-down angle" },
  { id: "dutch", label: "Dutch tilt", text: "dutch tilted angle" },
  { id: "over_shoulder", label: "Over the shoulder", text: "over-the-shoulder angle" },
];

export const LENSES: readonly ShotOption[] = [
  { id: "24", label: "24mm wide", text: "24mm wide-angle lens" },
  { id: "35", label: "35mm", text: "35mm lens" },
  { id: "50", label: "50mm natural", text: "50mm lens, natural perspective" },
  { id: "85", label: "85mm portrait", text: "85mm portrait lens at f/1.8, soft background" },
  { id: "100_macro", label: "100mm macro", text: "100mm macro lens, shallow focus" },
  { id: "200", label: "200mm telephoto", text: "200mm telephoto lens, compressed background" },
];

export const LIGHTING_STYLES: readonly ShotOption[] = [
  { id: "window", label: "Soft window light", text: "soft diffused window light from the side" },
  { id: "golden", label: "Golden hour", text: "warm golden-hour backlight with long soft shadows" },
  { id: "blue_hour", label: "Blue hour", text: "cool blue-hour ambient light with warm practical lights" },
  { id: "overcast", label: "Overcast daylight", text: "even overcast daylight, soft shadows" },
  { id: "noon", label: "Hard sunlight", text: "hard midday sunlight with crisp shadows" },
  { id: "studio", label: "Studio three-point", text: "clean three-point studio lighting" },
  { id: "rembrandt", label: "Rembrandt", text: "Rembrandt key light from camera left, moody shadows" },
  { id: "high_key", label: "High-key bright", text: "bright high-key lighting, minimal shadows" },
  { id: "low_key", label: "Low-key dramatic", text: "low-key chiaroscuro lighting, deep shadows" },
  { id: "neon", label: "Neon night", text: "magenta and cyan neon light with wet reflections" },
  { id: "rim", label: "Rim / silhouette", text: "strong rim backlight outlining the subject" },
  { id: "candle", label: "Candlelight", text: "warm flickering candlelight" },
];

export type ShotChoice = { move?: string; size?: string; angle?: string; lens?: string };

const textOf = (list: readonly ShotOption[], id: string | undefined) => list.find((o) => o.id === id)?.text;

/** The camera change written from the chosen controls, e.g. "slow push-in toward the subject, medium close-up, low angle looking up, 35mm lens". */
export function composeCamera(choice: ShotChoice, target: "image" | "video"): string {
  return [
    target === "video" ? textOf(CAMERA_MOVES, choice.move) : undefined,
    textOf(SHOT_SIZES, choice.size),
    textOf(CAMERA_ANGLES, choice.angle),
    textOf(LENSES, choice.lens),
  ]
    .filter(Boolean)
    .join(", ");
}

/** The lighting change for a named style, or "" for none. */
export function lightingText(id: string | undefined): string {
  return textOf(LIGHTING_STYLES, id) ?? "";
}
