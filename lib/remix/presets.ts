// Creator presets: configurations over the one shared remix engine. A preset
// sets the default Keep/Change/output, which controls are shown, what the
// references must include, extra prompt guidance and the honest list of what
// it cannot do. Pure, so every preset's behaviour is testable.

import type { ChangeElement, Conflict, KeepElement } from "./blueprintRules.ts";
import type { ReferenceMedia, ReferenceRole } from "./projectRules.ts";

export type OutputKind = "image" | "video" | "audio";

export type PresetRequirement =
  /** At least one reference with one of these roles. */
  | { kind: "role"; roles: ReferenceRole[]; message: string }
  /** At least one reference of one of these media types. */
  | { kind: "media"; media: ReferenceMedia[]; message: string };

export type Preset = {
  id: string;
  label: string;
  description: string;
  /** Output types this preset supports; the first is the default. */
  outputs: OutputKind[];
  /** Default output settings per type (merged with the engine defaults). */
  outputDefaults?: Partial<Record<OutputKind, Record<string, unknown>>>;
  /** Roles creators are guided to use, in order. */
  roles: ReferenceRole[];
  keep: { defaults: KeepElement[]; shown: KeepElement[] };
  change: { shown: ChangeElement[]; hints?: Partial<Record<ChangeElement, string>> };
  fidelity: number;
  /** Blocking: generation cannot start until met. */
  requirements: PresetRequirement[];
  /** Kept elements the preset relies on: turning one off is a warning. */
  essentialKeeps: KeepElement[];
  /** Extra line added to image/video prompts. Empty for audio-only presets. */
  promptGuidance: string;
  /** What this preset cannot do, shown to the creator. */
  unsupported: string[];
};

const PEOPLE_KEEP: KeepElement[] = ["character_identity", "face", "hair", "body", "clothing"];
const VISUAL_SCENE_CHANGE: ChangeElement[] = ["location", "background", "lighting", "weather", "time_of_day", "camera", "pose", "action", "style"];

export const PRESETS: readonly Preset[] = [
  {
    id: "photographer",
    label: "Photographer",
    description: "Reshoot a photo in a new location, light, weather, pose or camera setup.",
    outputs: ["image", "video"],
    roles: ["character", "environment", "style"],
    keep: { defaults: ["character_identity", "face", "clothing"], shown: [...PEOPLE_KEEP, "composition", "style", "lighting", "background"] },
    change: {
      shown: ["location", "weather", "lighting", "time_of_day", "background", "pose", "camera"],
      hints: { camera: "e.g. 85mm portrait, low angle", lighting: "e.g. golden hour backlight" },
    },
    fidelity: 75,
    requirements: [{ kind: "media", media: ["image"], message: "Add the photo you want to reshoot." }],
    essentialKeeps: [],
    promptGuidance: "Photographic realism: real camera optics, natural skin and fabric texture, physically plausible light.",
    unsupported: ["A campaign set varies one setting at a time (up to 6 variants)."],
  },
  {
    id: "fashion",
    label: "Fashion",
    description: "Consistent campaign shots of the same look: full body, medium, close-up, back, walking or detail.",
    outputs: ["image", "video"],
    roles: ["character", "clothing", "environment", "style"],
    keep: { defaults: ["character_identity", "face", "clothing"], shown: [...PEOPLE_KEEP, "style", "lighting", "background"] },
    change: {
      shown: ["camera", "pose", "action", "location", "background", "lighting"],
      hints: { camera: "full body / medium / close-up / back view / detail", action: "e.g. walking towards camera" },
    },
    fidelity: 80,
    requirements: [{ kind: "role", roles: ["clothing", "character"], message: "Add the outfit (clothing) or the model (character) to keep." }],
    essentialKeeps: ["clothing"],
    promptGuidance: "Fashion campaign: the garment's construction, fabric, fit and colour must match the reference exactly.",
    unsupported: ["For several views, use a campaign set (up to 6 views, each a separate run and charge)."],
  },
  {
    id: "product",
    label: "Product",
    description: "Ads that keep your product's shape, logo, brand colours and packaging.",
    outputs: ["image", "video"],
    roles: ["product", "environment", "style"],
    keep: { defaults: ["product", "logo", "brand_colors"], shown: ["product", "logo", "brand_colors", "composition", "lighting", "background"] },
    change: {
      shown: ["background", "location", "lighting", "camera", "time_of_day", "style"],
      hints: { background: "e.g. marble countertop, soft shadows" },
    },
    fidelity: 85,
    requirements: [{ kind: "role", roles: ["product"], message: "Mark at least one reference as the product." }],
    essentialKeeps: ["product"],
    promptGuidance: "Product ad: keep the product's exact shape, proportions, packaging, label and logo. Do not redesign it.",
    unsupported: ["Small label text and logos may not be reproduced exactly: check before publishing."],
  },
  {
    id: "filmmaker",
    label: "Filmmaker",
    description: "Keep composition, blocking, camera movement and pacing; change characters, locations, props or style.",
    outputs: ["video", "image"],
    outputDefaults: { video: { aspectRatio: "21:9", resolution: "1080p", duration: 10 } },
    roles: ["motion", "character", "environment", "style"],
    keep: { defaults: ["composition"], shown: ["composition", "lighting", "style", "character_identity", "face", "clothing", "background"] },
    change: {
      shown: ["location", "style", "lighting", "time_of_day", "weather", "action", "camera"],
      hints: { camera: "e.g. slow dolly-in, handheld" },
    },
    fidelity: 70,
    requirements: [{ kind: "media", media: ["image", "video"], message: "Add a shot (video) or a frame (image) to work from." }],
    essentialKeeps: [],
    promptGuidance: "Cinematic: keep the shot's composition, blocking and pacing; motivated camera movement; film-grade lighting.",
    unsupported: ["One clip per run (5–15 seconds; 20–30 seconds once priced); up to 4 timed shots inside it. Editing several clips together is not supported."],
  },
  {
    id: "music_producer",
    label: "Music producer",
    description: "Remix a track: keep melody, vocals or structure; change genre, instruments, mood, lyrics or tempo.",
    outputs: ["audio"],
    roles: ["music"],
    keep: { defaults: ["melody", "song_structure"], shown: ["melody", "vocals", "lyrics", "song_structure"] },
    change: { shown: ["genre", "instruments", "mood", "tempo", "lyrics"], hints: { tempo: "e.g. slower, half-time feel" } },
    fidelity: 60,
    requirements: [{ kind: "media", media: ["audio"], message: "Add the track to remix." }],
    essentialKeeps: [],
    promptGuidance: "",
    unsupported: [
      "The source's tempo and key are measured when stable; the remix follows them by guidance, not exactly, and the result is not measured.",
      "Stems can be split from a finished result by AI separation (separate charge; some bleed between stems). Arrangement editing is not supported.",
    ],
  },
  {
    id: "vocalist",
    label: "Vocalist / podcaster",
    description: "Use your own voice (or one you have written consent for) in a remix or a lip-synced video.",
    outputs: ["audio", "video"],
    roles: ["voice", "character", "music"],
    keep: { defaults: ["vocals", "lyrics"], shown: ["vocals", "lyrics", "melody", "song_structure", "character_identity", "face"] },
    change: { shown: ["genre", "instruments", "mood", "location", "background", "lighting"] },
    fidelity: 75,
    requirements: [{ kind: "role", roles: ["voice"], message: "Add a voice recording and confirm whose voice it is." }],
    essentialKeeps: [],
    promptGuidance: "The person's lip movement must follow the voice recording closely.",
    unsupported: [
      "Voice cleanup and dubbing (translation in a copy of the voice) are separate steps on a finished result or an uploaded track; dubbing needs voice consent and is not lip-synced.",
      "Narration from a script uses AI stock voices; your own voice can't be used for narration.",
      "Only your own voice, or a voice you have written consent for.",
      "Lip-sync accuracy is not checked.",
    ],
  },
  {
    id: "social",
    label: "YouTuber / social",
    description: "Short vertical clips and thumbnails with a strong hook.",
    outputs: ["video", "image"],
    outputDefaults: { video: { aspectRatio: "9:16", resolution: "720p", duration: 10 }, image: { aspectRatio: "9:16" } },
    roles: ["character", "motion", "music", "environment"],
    keep: { defaults: ["character_identity", "face"], shown: [...PEOPLE_KEEP, "style", "background"] },
    change: { shown: ["action", "location", "background", "camera", "style", "lighting"], hints: { action: "what happens in the first second" } },
    fidelity: 65,
    requirements: [{ kind: "media", media: ["image", "video"], message: "Add a picture or clip of the creator or subject." }],
    essentialKeeps: [],
    promptGuidance: "Short-form social: a clear hook in the first second, subject centred and readable at phone size.",
    unsupported: [
      "Captions are made after generation from the speech (files and an optional burned-in copy); other on-screen text is not added.",
      "A B-roll pack is a campaign set of up to 6 short clips, each a separate run and charge.",
    ],
  },
  {
    id: "advertiser",
    label: "Advertiser / agency",
    description: "Brand-consistent campaign variants with product, people, voice and music.",
    outputs: ["image", "video"],
    roles: ["product", "character", "environment", "music", "voice"],
    keep: { defaults: ["product", "logo", "brand_colors"], shown: ["product", "logo", "brand_colors", "character_identity", "face", "clothing", "style", "composition"] },
    change: { shown: ["location", "background", "lighting", "camera", "action", "time_of_day", "style"] },
    fidelity: 80,
    requirements: [{ kind: "role", roles: ["product"], message: "Mark the product (or branded item) the campaign is about." }],
    essentialKeeps: ["product", "brand_colors"],
    promptGuidance: "Brand campaign: product is the hero, on-brand colours, clean premium finish.",
    unsupported: ["Ad copy and headlines are not rendered: add text in your editor.", "A campaign set varies one setting at a time (up to 6 variants)."],
  },
  {
    id: "game_dev",
    label: "Game developer",
    description: "Character and environment concept variations, cinematics and promo art.",
    outputs: ["image", "video"],
    roles: ["character", "environment", "style", "motion"],
    keep: { defaults: ["character_identity", "style"], shown: ["character_identity", "face", "hair", "body", "clothing", "style", "composition"] },
    change: { shown: ["location", "pose", "action", "lighting", "weather", "time_of_day", "camera"] },
    fidelity: 70,
    requirements: [{ kind: "media", media: ["image", "video"], message: "Add character or environment art to vary." }],
    essentialKeeps: [],
    promptGuidance: "Game concept art: consistent character design, readable silhouette, production-quality concept finish.",
    unsupported: ["3D models, sprites and game-ready assets are not generated."],
  },
  {
    id: "influencer",
    label: "Influencer",
    description: "New places and styles while trying to keep your identity.",
    outputs: ["image", "video"],
    roles: ["character", "environment", "style"],
    keep: { defaults: ["character_identity", "face", "hair"], shown: [...PEOPLE_KEEP, "style"] },
    change: { shown: [...VISUAL_SCENE_CHANGE, "clothing"] },
    fidelity: 80,
    requirements: [{ kind: "role", roles: ["character"], message: "Mark the photo of you as the character." }],
    essentialKeeps: ["character_identity"],
    promptGuidance: "Keep the person natural: do not reshape the face or body, do not smooth skin or change age.",
    unsupported: [
      "Identity is checked by an AI visual check only, so results can differ slightly.",
      "Only use photos of people who agreed to it.",
    ],
  },
  {
    id: "multimodal",
    label: "Multimodal creator",
    description: "Combine images, videos and audio in one plan.",
    outputs: ["video", "image", "audio"],
    roles: ["character", "environment", "style", "motion", "music", "voice", "product", "clothing", "other"],
    keep: { defaults: [], shown: [] },
    change: { shown: [] },
    fidelity: 70,
    requirements: [],
    essentialKeeps: [],
    promptGuidance: "",
    unsupported: ["Text references are used as written direction only."],
  },
];

export function getPreset(id: unknown): Preset | null {
  return PRESETS.find((p) => p.id === id) ?? null;
}

export const PRESET_IDS = PRESETS.map((p) => p.id);

type PresetReference = { role: string; media_type: string };
type PresetInput = { keep: KeepElement[]; output: { type: string } };

/** Preset rules on top of the engine's own conflicts. */
export function presetConflicts(preset: Preset, input: PresetInput, refs: PresetReference[]): Conflict[] {
  const conflicts: Conflict[] = [];

  if (!preset.outputs.includes(input.output.type as OutputKind)) {
    conflicts.push({
      code: "preset_output_not_supported",
      severity: "blocking",
      message: `The ${preset.label} preset makes ${preset.outputs.join(" or ")} remixes, not ${input.output.type}.`,
    });
  }

  for (const req of preset.requirements) {
    const met =
      req.kind === "role"
        ? refs.some((r) => (req.roles as string[]).includes(r.role))
        : refs.some((r) => (req.media as string[]).includes(r.media_type));
    if (!met) {
      conflicts.push({ code: `preset_needs_${req.kind}_${(req.kind === "role" ? req.roles : req.media).join("_")}`, severity: "blocking", message: req.message });
    }
  }

  // Audio keeps don't apply to a video made with the same preset (and vice versa).
  const isAudio = input.output.type === "audio";
  const audioKeeps: KeepElement[] = ["melody", "vocals", "lyrics", "song_structure"];
  const dropped = preset.essentialKeeps.filter((k) => audioKeeps.includes(k) === isAudio && !input.keep.includes(k));
  if (dropped.length) {
    conflicts.push({
      code: "preset_essential_keep_off",
      severity: "warning",
      message: `The ${preset.label} preset is built around keeping ${dropped.map((k) => k.replace(/_/g, " ")).join(", ")}; it is turned off.`,
    });
  }

  return conflicts;
}

/** The starting Keep/Change/Add input a preset gives a new plan. */
export function presetStartingInput(preset: Preset, outputType: OutputKind = preset.outputs[0]) {
  const isAudio = outputType === "audio";
  const audioKeeps: KeepElement[] = ["melody", "vocals", "lyrics", "song_structure"];
  return {
    keep: preset.keep.defaults.filter((k) => audioKeeps.includes(k) === isAudio),
    change: {},
    add: [] as string[],
    instruction: "",
    fidelity: preset.fidelity,
    output: { type: outputType, ...(preset.outputDefaults?.[outputType] ?? {}) },
  };
}
