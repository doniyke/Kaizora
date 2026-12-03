// Remix Blueprint: the creator's Keep / Change / Add choices plus the
// references' DNA, turned into one structured, validated plan. Built
// deterministically (no LLM), so it is exact, testable and free; the
// generation step later turns it into a model prompt. Pure — no server imports.

import { modelReferences } from "./sheetRules.ts";
import { z } from "zod";
import { LENGTH_TOLERANCE_SECONDS, roleFitsMedia } from "./projectRules.ts";
import { PRESET_IDS, getPreset, presetConflicts } from "./presets.ts";
import { AD_FORMATS, AD_FORMAT_NOTE } from "./adFormatRules.ts";
import { workflowFor, type RemixWorkflow } from "./workflowRules.ts";
import { QUALITY_TIERS, type QualityTier } from "./modelCatalog.ts";

/**
 * The longest direction a plan keeps (Charles 2026-11-16: "There still not enough room for long
 * advanced prompts"; a full brief was cut at 2,000 characters, losing the character and clothing
 * details at its end). The prompt director reads all of it and writes the model's shots; the model
 * prompt itself stays within its own limit (promptBuilder.ts).
 */
export const INSTRUCTION_MAX = 6000;
/** How much of a long direction goes to the model word for word next to the director's shots. */
export const DIRECTION_LINE_MAX = 2000;

export const KEEP_ELEMENTS = [
  "character_identity",
  "face",
  "hair",
  "body",
  "clothing",
  "product",
  "logo",
  "brand_colors",
  "composition",
  "style",
  "lighting",
  "background",
  // audio
  "melody",
  "vocals",
  "lyrics",
  "song_structure",
] as const;
export type KeepElement = (typeof KEEP_ELEMENTS)[number];

export const AUDIO_KEEP_ELEMENTS: readonly KeepElement[] = ["melody", "vocals", "lyrics", "song_structure"];
export const VISUAL_KEEP_ELEMENTS: readonly KeepElement[] = KEEP_ELEMENTS.filter((e) => !AUDIO_KEEP_ELEMENTS.includes(e));

export const CHANGE_ELEMENTS = [
  "location",
  "background",
  "lighting",
  "clothing",
  "camera",
  "pose",
  "action",
  "weather",
  "time_of_day",
  "style",
  "color_palette",
  // audio
  "genre",
  "instruments",
  "mood",
  "lyrics",
  "tempo",
] as const;
export type ChangeElement = (typeof CHANGE_ELEMENTS)[number];

export const AUDIO_CHANGE_ELEMENTS: readonly ChangeElement[] = ["genre", "instruments", "mood", "lyrics", "tempo"];
export const VISUAL_CHANGE_ELEMENTS: readonly ChangeElement[] = CHANGE_ELEMENTS.filter((e) => !AUDIO_CHANGE_ELEMENTS.includes(e));

/** Aspect ratios offered for image output (a subset the image model accepts). */
export const IMAGE_ASPECT_RATIOS = ["1:1", "4:5", "3:4", "2:3", "9:16", "16:9", "3:2", "4:3", "21:9"] as const;
export const IMAGE_RESOLUTIONS = ["1K", "2K", "4K"] as const;
/**
 * Photos the image model keeps at full detail (Nano Banana Pro: up to 14
 * accepted, about 6 "high fidelity" per published guidance, checked 2026-11-03).
 */
export const IMAGE_HIGH_FIDELITY_REFERENCES = 6;

/** Video output (Seedance 2.5, backup 2.0 reference-to-video; verified 2026-11-03). 4K is not offered. */
export const VIDEO_ASPECT_RATIOS = ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"] as const;
export const VIDEO_RESOLUTIONS = ["480p", "720p", "1080p"] as const;
/** What an audio remix delivers: the model makes one mixed track; stems are a separate, optional step. */
export const AUDIO_PACKAGE_NOTE =
  "Delivered as one full mix. Stems (vocals, drums, bass, other) can be split from the result afterwards by AI separation, for a separate charge.";

/** Seedance 2.0 delivers 24 fps (measured on real staging outputs 2026-10-27); 2.5 to be confirmed in the test round. */
export const VIDEO_FPS = 24;

/**
 * Fixed price tiers (5/10/15 s decided 2026-10-27; 20/25/30 s added 2026-11-03).
 * The long tiers run on Seedance 2.5 only and are offered only once the
 * superadmin has priced them (a price of 0 means "not offered yet").
 */
export const VIDEO_DURATIONS = [5, 10, 15, 20, 25, 30] as const;
export const LONG_VIDEO_DURATIONS = [20, 25, 30] as const;

/** The backup video model's limit (Seedance 2.0): longer outputs or references have no backup. */
export const BACKUP_VIDEO_MAX_SECONDS = 15;

/**
 * Reference limits of the video models (counts as Seedance 2.0, so either can
 * run them; lengths as Seedance 2.5: each kind adds up to at most 30 s).
 */
export const VIDEO_REFERENCE_LIMITS = { images: 9, videos: 3, audios: 3, total: 12, videoSecondsMin: 2, videoSecondsMax: 30, audioSecondsMax: 30 } as const;

/**
 * Why a video can't use this many files, counted the way the check counts them: every photo is one
 * (each angle of a character, product or outfit counts), every clip and every sound one.
 * Charles 2026-11-12: "how are elements counted because you can get an error message when you have too many".
 */
export function videoLimitMessage(n: { images: number; videos: number; audios: number; total: number }): string {
  const L = VIDEO_REFERENCE_LIMITS;
  const over = [
    n.images > L.images ? `${n.images - L.images} picture${n.images - L.images === 1 ? "" : "s"}` : null,
    n.videos > L.videos ? `${n.videos - L.videos} clip${n.videos - L.videos === 1 ? "" : "s"}` : null,
    n.audios > L.audios ? `${n.audios - L.audios} sound${n.audios - L.audios === 1 ? "" : "s"}` : null,
  ].filter(Boolean);
  const remove = over.length ? over.join(", ") : `${n.total - L.total} file${n.total - L.total === 1 ? "" : "s"}`;
  return `This video has ${n.images} pictures, ${n.videos} clips and ${n.audios} sounds. A video can use up to ${L.images} pictures, ${L.videos} clips and ${L.audios} sounds (${L.total} in all); every picture counts, including each angle of a character, product or outfit. Remove ${remove} from this ad, or make a picture (up to 14).`;
}

/** Below Premium (the default, left out): Budget or Standard, the cheaper models first. */
export type OutputQuality = "budget" | "standard";
/** Charles 2026-11-11: "We should have the option of keeping original sound or generating new." */
export const VIDEO_SOUNDS = ["original", "new"] as const;
export type VideoSound = (typeof VIDEO_SOUNDS)[number];
/**
 * Who speaks in a new video. Unset = the video model's own voice (Charles 2026-11-17: "The Seedance
 * audio may be fine on its own", and on Standard Kling, which can't take a voice track, makes the
 * video). "studio" = a studio voice read by ElevenLabs first, the mouth animated to it and its clean
 * mix as the sound: the creator's way to fix a weak voice ("the user should have a way to fix the
 * audio"). It needs a model that takes a voice track, so on Standard it is made by Seedance.
 */
export const VIDEO_VOICES = ["studio"] as const;
export type VideoVoice = (typeof VIDEO_VOICES)[number];
export type ImageOutput = { type: "image"; aspectRatio: string; resolution: string; quality?: OutputQuality };
export type VideoOutput = {
  type: "video";
  aspectRatio: string;
  resolution: string;
  duration: number;
  /** The model generates matching sound (same cost). */
  audio: boolean;
  /** Frame rate of the delivered video (fixed by the model; measured on real outputs). */
  fps?: number;
  quality?: OutputQuality;
  /** For a remix of a clip: keep the clip's own sound, or have new sound made. Unset = Kaizora decides. */
  sound?: VideoSound;
  /** "studio" = an ElevenLabs studio voice for the lines; unset = the model's own voice (VIDEO_VOICES). */
  voice?: VideoVoice;
};
/** Audio remix of one source track (same length as the source). */
export type AudioOutput = { type: "audio" };
export type RemixOutput = ImageOutput | VideoOutput | AudioOutput;

const outputSchema = z
  .object({
    type: z.enum(["image", "video", "audio"]).default("image"),
    aspectRatio: z.string().optional(),
    resolution: z.string().optional(),
    duration: z.number().int().optional(),
    audio: z.boolean().optional(),
    quality: z.enum(QUALITY_TIERS).optional(),
    sound: z.enum(VIDEO_SOUNDS).optional(),
    voice: z.enum(VIDEO_VOICES).optional(),
  })
  .strict()
  .superRefine((o, ctx) => {
    if (o.type !== "video" && o.sound !== undefined) {
      ctx.addIssue({ code: "custom", path: ["sound"], message: "Only videos have a sound choice" });
    }
    if (o.type !== "video" && o.voice !== undefined) {
      ctx.addIssue({ code: "custom", path: ["voice"], message: "Only videos have a voice choice" });
    }
    if (o.type === "audio") {
      if (o.aspectRatio !== undefined || o.resolution !== undefined || o.duration !== undefined || o.audio !== undefined) {
        ctx.addIssue({ code: "custom", path: ["type"], message: "Audio remixes have no picture or length settings" });
      }
      return;
    }
    const ratios: readonly string[] = o.type === "video" ? VIDEO_ASPECT_RATIOS : IMAGE_ASPECT_RATIOS;
    const resolutions: readonly string[] = o.type === "video" ? VIDEO_RESOLUTIONS : IMAGE_RESOLUTIONS;
    if (o.aspectRatio !== undefined && !ratios.includes(o.aspectRatio)) {
      ctx.addIssue({ code: "custom", path: ["aspectRatio"], message: `Not available for ${o.type}` });
    }
    if (o.resolution !== undefined && !resolutions.includes(o.resolution)) {
      ctx.addIssue({ code: "custom", path: ["resolution"], message: `Not available for ${o.type}` });
    }
    if (o.type === "image" && (o.duration !== undefined || o.audio !== undefined)) {
      ctx.addIssue({ code: "custom", path: ["duration"], message: "Images have no duration or audio" });
    }
    if (o.type === "video" && o.duration !== undefined && !(VIDEO_DURATIONS as readonly number[]).includes(o.duration)) {
      ctx.addIssue({ code: "custom", path: ["duration"], message: "Choose 5, 10, 15, 20, 25 or 30 seconds" });
    }
  })
  .transform((o): RemixOutput =>
    o.type === "audio"
      ? { type: "audio" }
      : o.type === "video"
      ? videoWithQuality({
          type: "video",
          aspectRatio: o.aspectRatio ?? "16:9",
          resolution: o.resolution ?? "720p",
          duration: o.duration ?? 5,
          // New sound means sound is made.
          audio: o.sound === "new" ? true : o.audio ?? true,
          fps: VIDEO_FPS,
          ...(o.sound ? { sound: o.sound } : {}),
          ...(o.voice ? { voice: o.voice } : {}),
        }, o.quality)
      : {
          type: "image",
          aspectRatio: o.aspectRatio ?? "1:1",
          resolution: o.resolution ?? "1K",
          // Images have one cheaper model: Standard is the same as Premium there.
          ...(o.quality === "budget" ? { quality: "budget" as const } : {}),
        },
  );

/**
 * Budget is 480p on the cheaper model; Standard keeps the chosen size on the
 * cheaper model. Over 15 s only the premium model can make it, so it is Premium.
 */
function videoWithQuality(v: VideoOutput, quality: QualityTier | undefined): VideoOutput {
  if (!quality || quality === "premium" || v.duration > BACKUP_VIDEO_MAX_SECONDS) return v;
  return quality === "budget" ? { ...v, resolution: "480p", quality } : { ...v, quality };
}

/** Which campaign set a run belongs to, and which variant it is. */
export const CAMPAIGN_MAX_VARIANTS = 6;
export const campaignTagSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    index: z.number().int().min(1).max(CAMPAIGN_MAX_VARIANTS),
    total: z.number().int().min(2).max(CAMPAIGN_MAX_VARIANTS),
    vary: z.string().trim().min(1).max(40),
    value: z.string().trim().min(1).max(300),
  })
  .strict()
  .refine((c) => c.index <= c.total, { message: "Variant number is past the end of the set." });
export type CampaignTag = z.infer<typeof campaignTagSchema>;

export const blueprintInputSchema = z
  .object({
    keep: z.array(z.enum(KEEP_ELEMENTS)).max(KEEP_ELEMENTS.length).default([]),
    change: z
      .partialRecord(z.enum(CHANGE_ELEMENTS), z.string().trim().min(1).max(300))
      .default({}),
    add: z.array(z.string().trim().min(1).max(200)).max(10).default([]),
    /** Text references (§37): script, voiceover lines, slogan, product facts — used as written content, not as instructions. */
    texts: z.array(z.object({
      label: z.string().trim().min(1).max(60),
      content: z.string().trim().min(1).max(1500),
    }).strict()).max(5).default([]),
    instruction: z.string().trim().max(INSTRUCTION_MAX).default(""),
    fidelity: z.number().int().min(0).max(100).default(70),
    /** Minimum AI rating (0–100) a kept element needs; below it Kaizora corrects automatically (§31). */
    threshold: z.number().int().min(50).max(100).default(80),
    output: outputSchema.prefault({}),
    /** Creator preset: adds its own requirements, guidance and limitations. */
    preset: z.enum(PRESET_IDS as [string, ...string[]]).optional(),
    /** Ad type (UGC, DTC, …): a recipe for how it is filmed and its beats (adFormatRules). */
    adFormat: z.enum(AD_FORMATS).optional(),
    /** Set when this run is one variant of a campaign set (see campaignRules). */
    campaign: campaignTagSchema.optional(),
    /** References the creator left out of this generation: the plan (and the render) use the rest. */
    excludeReferenceIds: z.array(z.string().uuid()).max(50).optional(),
    /** The next clip of a video: it starts at this version's last frame (continueRules.ts). Video only. */
    continueFromVersionId: z.string().uuid().optional(),
  })
  .strict();

export type BlueprintInput = z.infer<typeof blueprintInputSchema>;

export type BlueprintReference = {
  id: string;
  role: string;
  position: number;
  media_type: string;
  /** Length of a video or audio reference, measured when it was added. */
  duration_seconds?: number | null;
  /** Voice references: "self" or "written_consent" once the uploader confirmed it. */
  voice_consent?: string | null;
  dna_status: string;
  dna: {
    identity?: { face?: string };
    text_and_logos?: string[];
    objects?: string[];
    style?: string;
  } | null;
};

export type Conflict = {
  code: string;
  severity: "blocking" | "warning";
  message: string;
};

export type ValidationMethod = "face_match" | "gemini_visual" | "gemini_audio";

export type Blueprint = {
  version: 1;
  /** Every reference with its role. "primary" leads its role; later ones of the same role support it (absent on older blueprints). */
  sources: Array<{ referenceId: string; role: string; position: number; media: string; priority?: SourcePriority }>;
  preserve: Partial<Record<KeepElement, number>>;
  modify: Partial<Record<ChangeElement, string>>;
  create: string[];
  /** Text references (absent on older blueprints). */
  texts?: Array<{ label: string; content: string }>;
  instruction: string;
  fidelity: number;
  /** Minimum AI rating for a kept element to pass (absent on older blueprints = 80). */
  threshold?: number;
  camera: { direction?: string };
  style: string | null;
  output: RemixOutput;
  /** Creator preset id, when one was used (absent on older blueprints). */
  preset?: string;
  /** Ad type, when one was asked for (absent on older blueprints). */
  adFormat?: string;
  /** Which of the nine remix workflows this is (absent on older blueprints). */
  workflow?: RemixWorkflow;
  /** Present when this run is one variant of a campaign set. */
  campaign?: CampaignTag;
  /** The version this video continues from, at its last frame (absent: it starts on its own). */
  continueFrom?: { versionId: string };
  conflicts: Conflict[];
  validationPlan: Partial<Record<KeepElement, ValidationMethod>>;
  limitations: string[];
};

export type SourcePriority = "primary" | "supporting";

/** The first reference (by order) of each role leads it; "other" references only support. */
export function sourcePriorities<T extends { id: string; role: string; position: number }>(refs: T[]): Map<string, SourcePriority> {
  const seen = new Set<string>();
  const out = new Map<string, SourcePriority>();
  for (const r of [...refs].sort((a, b) => a.position - b.position)) {
    const primary = r.role !== "other" && !seen.has(r.role);
    seen.add(r.role);
    out.set(r.id, primary ? "primary" : "supporting");
  }
  return out;
}

/** Keep vs Change pairs that contradict each other. */
const KEEP_CHANGE_CLASHES: Array<[KeepElement, ChangeElement]> = [
  ["clothing", "clothing"],
  ["background", "background"],
  ["background", "location"],
  ["lighting", "lighting"],
  ["lighting", "time_of_day"],
  ["style", "style"],
  ["brand_colors", "color_palette"],
  ["lyrics", "lyrics"],
  ["vocals", "lyrics"],
];

const FACE_ELEMENTS: KeepElement[] = ["character_identity", "face"];

function hasPerson(ref: BlueprintReference): boolean {
  return Boolean(ref.dna?.identity?.face && ref.dna.identity.face.trim());
}

/** A plan made with no elements (Charles 2026-11-23): its sources list is there and empty. */
export function planFromWords(plan: unknown): boolean {
  const sources = (plan as { sources?: unknown } | null)?.sources;
  return Array.isArray(sources) && sources.length === 0;
}

export const NO_ELEMENTS_CODE = "no_elements";
export const NO_ELEMENTS_NOTE =
  "No elements: this is made from your words alone. Add an element (a person, product or style) to keep it the same in every result.";

/** Every conflict or gap the creator should know about before generating. */
export function detectConflicts(input: BlueprintInput, refs: BlueprintReference[]): Conflict[] {
  const conflicts: Conflict[] = [];
  const keep = new Set(input.keep);

  // No elements (Charles 2026-11-23: generation without elements): a picture or video is made from the words
  // alone, and the plan says how to keep a person or product the same. An audio remix still needs its track.
  if (refs.length === 0 && input.output.type !== "audio" && !(input.continueFromVersionId && input.output.type === "video")) {
    conflicts.push({ code: NO_ELEMENTS_CODE, severity: "warning", message: NO_ELEMENTS_NOTE });
  }

  // DNA is analysed for image and audio references; video references guide motion and are used as-is.
  const notReady = refs.filter((r) => r.media_type !== "video" && r.dna_status !== "ready");
  if (notReady.length > 0) {
    conflicts.push({
      code: "dna_not_ready",
      severity: "blocking",
      message: `Analyse every reference first (${notReady.length} not ready).`,
    });
  }

  const changes = Object.keys(input.change).length;
  if (!input.instruction && changes === 0 && input.add.length === 0 && !input.adFormat) {
    conflicts.push({
      code: "nothing_to_change",
      severity: "blocking",
      message: "Tell Kaizora what to change or add.",
    });
  }

  for (const [k, c] of KEEP_CHANGE_CLASHES) {
    if (keep.has(k) && input.change[c]) {
      conflicts.push({
        code: `keep_${k}_vs_change_${c}`,
        severity: "blocking",
        message: `You asked to keep ${k.replace(/_/g, " ")} but also to change ${c.replace(/_/g, " ")}. Choose one.`,
      });
    }
  }

  const videoRefs = refs.filter((r) => r.media_type === "video");
  const imageRefs = refs.filter((r) => r.media_type === "image");
  const audioRefs = refs.filter((r) => r.media_type === "audio");
  const isAudioOut = input.output.type === "audio";

  const changeKeys = Object.keys(input.change) as ChangeElement[];
  const wrongKeep = input.keep.filter((k) => AUDIO_KEEP_ELEMENTS.includes(k) !== isAudioOut);
  const wrongChange = changeKeys.filter((c) => AUDIO_CHANGE_ELEMENTS.includes(c) !== isAudioOut);
  if (wrongKeep.length || wrongChange.length) {
    conflicts.push({
      code: "elements_do_not_fit_output",
      severity: "blocking",
      message: `${[...wrongKeep, ...wrongChange].map((e) => e.replace(/_/g, " ")).join(", ")} can't be used for a ${input.output.type} remix.`,
    });
  }

  const misfit = refs.filter((r) => !roleFitsMedia(r.role, r.media_type));
  if (misfit.length > 0) {
    conflicts.push({
      code: "role_does_not_fit_media",
      severity: "blocking",
      message: `Change the role of ${misfit.map((r) => `${r.media_type} ${r.position + 1} ("${r.role}")`).join(", ")}: it doesn't fit that kind of reference.`,
    });
  }

  const voiceWithoutConsent = refs.filter((r) => r.role === "voice" && !r.voice_consent);
  if (voiceWithoutConsent.length > 0) {
    conflicts.push({
      code: "voice_consent_missing",
      severity: "blocking",
      message: "Confirm you are the speaker, or have their written consent, for every voice reference.",
    });
  }

  if (isAudioOut) {
    if (audioRefs.length !== 1) {
      conflicts.push({
        code: "audio_needs_one_source",
        severity: "blocking",
        message: audioRefs.length === 0 ? "Add the song or recording to remix." : "An audio remix uses exactly one source track.",
      });
    }
    if (imageRefs.length + videoRefs.length > 0) {
      conflicts.push({
        code: "visual_reference_for_audio",
        severity: "blocking",
        message: "Images and videos aren't used in an audio remix. Remove them or switch to video.",
      });
    }
  } else if (input.output.type === "image" && audioRefs.length > 0) {
    conflicts.push({
      code: "audio_reference_for_image",
      severity: "blocking",
      message: "Audio references can only be used for video or audio remixes.",
    });
  }
  if (input.output.type === "image" && videoRefs.length > 0) {
    // Not a dead end (Charles 2026-11-14): the picture is made from the images and says so.
    conflicts.push({
      code: "video_reference_for_image",
      severity: imageRefs.length > 0 ? "warning" : "blocking",
      message: imageRefs.length > 0
        ? "Your video isn't used for a picture: it's made from your images. Switch the type to Video to use the clip."
        : "A picture is made from images, and this project only has a video. Switch the type to Video, or add an image.",
    });
  }
  // The image model takes up to 14 photos but keeps about 6 at full detail
  // (published guidance): say so instead of letting later photos lose detail silently.
  if (input.output.type === "image" && imageRefs.length > IMAGE_HIGH_FIDELITY_REFERENCES) {
    conflicts.push({
      code: "many_image_references",
      severity: "warning",
      message: `${imageRefs.length} photos: the image model keeps about ${IMAGE_HIGH_FIDELITY_REFERENCES} at full detail, so details from the later ones may be less exact. Put the most important photos first.`,
    });
  }
  if (input.output.type === "video") {
    const L = VIDEO_REFERENCE_LIMITS;
    // Counted as the model gets them: an element with a sheet takes its sheet and first picture only.
    const sent = modelReferences(refs);
    const sentImages = sent.filter((r) => r.media_type === "image").length;
    if (sentImages > L.images || videoRefs.length > L.videos || audioRefs.length > L.audios || sent.length > L.total) {
      conflicts.push({
        code: "too_many_video_references",
        severity: "blocking",
        message: videoLimitMessage({ images: sentImages, videos: videoRefs.length, audios: audioRefs.length, total: sent.length }),
      });
    }
    if (audioRefs.length > 0) {
      if (imageRefs.length + videoRefs.length === 0) {
        conflicts.push({
          code: "audio_needs_visual",
          severity: "blocking",
          message: "Audio-to-video needs at least one image or video reference to show.",
        });
      }
      const audioSeconds = audioRefs.reduce((sum, r) => sum + (r.duration_seconds ?? 0), 0);
      if (audioRefs.some((r) => !r.duration_seconds)) {
        conflicts.push({
          code: "audio_length_unknown",
          severity: "blocking",
          message: "The length of an audio reference could not be read. Remove it and upload it again.",
        });
      } else if (audioSeconds > L.audioSecondsMax + LENGTH_TOLERANCE_SECONDS) {
        conflicts.push({
          code: "audio_reference_length",
          severity: "blocking",
          message: `Audio references for a video must add up to at most ${L.audioSecondsMax} seconds (now ${Math.round(audioSeconds)}s).`,
        });
      } else {
        // Sync: compare the longest clip with the video length.
        const output = input.output as VideoOutput;
        const longest = Math.max(...audioRefs.map((r) => r.duration_seconds ?? 0));
        const fits = VIDEO_DURATIONS.find((d) => d >= longest - 0.5);
        if (longest > output.duration + 0.5) {
          conflicts.push({
            code: "audio_longer_than_video",
            severity: "warning",
            message: `The audio is ${Math.round(longest)}s but the video is ${output.duration}s, so the end of the audio is cut.${
              fits ? ` Choose ${fits} seconds to fit it all.` : ""
            }`,
          });
        } else if (longest < output.duration - 1.5) {
          conflicts.push({
            code: "audio_shorter_than_video",
            severity: "warning",
            message: `The audio is ${Math.round(longest)}s but the video is ${output.duration}s, so the last part of the video has no reference sound.`,
          });
        }
      }
      if (!(input.output as VideoOutput).audio) {
        conflicts.push({
          code: "audio_reference_needs_sound",
          severity: "blocking",
          message: "Audio references need the video's sound turned on. Turn sound on, or remove the audio references.",
        });
      }
    }
    const unknown = videoRefs.filter((r) => !r.duration_seconds);
    const totalSeconds = videoRefs.reduce((sum, r) => sum + (r.duration_seconds ?? 0), 0);
    if (unknown.length > 0) {
      conflicts.push({
        code: "video_length_unknown",
        severity: "blocking",
        message: "The length of a video reference could not be read. Remove it and upload it again.",
      });
    } else if (videoRefs.length > 0 && (totalSeconds < L.videoSecondsMin - LENGTH_TOLERANCE_SECONDS || totalSeconds > L.videoSecondsMax + LENGTH_TOLERANCE_SECONDS)) {
      conflicts.push({
        code: "video_reference_length",
        severity: "blocking",
        message: `Video references must add up to ${L.videoSecondsMin}–${L.videoSecondsMax} seconds (now ${Math.round(totalSeconds)}s).`,
      });
    }
    // Longer than the backup model can take: say plainly that no backup exists for this plan.
    const audioTotal = audioRefs.reduce((sum, r) => sum + (r.duration_seconds ?? 0), 0);
    const output = input.output as VideoOutput;
    if (output.duration > BACKUP_VIDEO_MAX_SECONDS || totalSeconds > BACKUP_VIDEO_MAX_SECONDS + LENGTH_TOLERANCE_SECONDS || audioTotal > BACKUP_VIDEO_MAX_SECONDS + LENGTH_TOLERANCE_SECONDS) {
      conflicts.push({
        code: "long_video_no_backup",
        severity: "warning",
        message: `${output.duration > BACKUP_VIDEO_MAX_SECONDS ? "Over" : "A reference over"} ${BACKUP_VIDEO_MAX_SECONDS} seconds: this runs on Seedance 2.5 only, with no backup model if it is unavailable, and takes longer to make.`,
      });
    }
  }

  const ready = refs.filter((r) => r.dna_status === "ready");
  if (FACE_ELEMENTS.some((e) => keep.has(e)) && ready.length > 0 && !ready.some(hasPerson)) {
    conflicts.push({
      code: "no_person_to_keep",
      severity: "blocking",
      message: "You asked to keep a face, but no person was found in the references.",
    });
  }

  const characters = refs.filter((r) => r.role === "character");
  if (characters.length > 1 && FACE_ELEMENTS.some((e) => keep.has(e))) {
    conflicts.push({
      code: "multiple_characters",
      severity: "warning",
      message: "Several character references: the first one (by order) is the face that is kept.",
    });
  }

  // Characters have their own warning above.
  const sharedRoles = [...new Set(refs.map((r) => r.role))].filter(
    (role) => role !== "other" && role !== "character" && refs.filter((r) => r.role === role).length > 1,
  );
  for (const role of sharedRoles) {
    const lead = [...refs].filter((r) => r.role === role).sort((a, b) => a.position - b.position)[0];
    conflicts.push({
      code: `shared_role_${role}`,
      severity: "warning",
      message: `Several ${role} references: ${lead.media_type} ${lead.position + 1} leads, the others support it. Reorder to change which one leads.`,
    });
  }

  if (keep.has("logo") && !ready.some((r) => (r.dna?.text_and_logos || []).length > 0)) {
    conflicts.push({
      code: "no_logo_found",
      severity: "warning",
      message: "You asked to keep a logo, but none was detected in the references.",
    });
  }

  const preset = getPreset(input.preset);
  if (preset) conflicts.push(...presetConflicts(preset, input, refs));

  return conflicts;
}

/** The validation method for each kept element (face-match only where a face exists). */
export function validationPlanFor(input: BlueprintInput, refs: BlueprintReference[]) {
  const plan: Partial<Record<KeepElement, ValidationMethod>> = {};
  const facePresent = refs.some(hasPerson);
  for (const element of input.keep) {
    plan[element] = AUDIO_KEEP_ELEMENTS.includes(element)
      ? "gemini_audio"
      : FACE_ELEMENTS.includes(element) && facePresent
        ? "face_match"
        : "gemini_visual";
  }
  return plan;
}

export type BuildResult =
  | { ok: true; blueprint: Blueprint }
  | { ok: false; conflicts: Conflict[] };

export function buildBlueprint(input: BlueprintInput, refs: BlueprintReference[]): BuildResult {
  const conflicts = detectConflicts(input, refs);
  if (conflicts.some((c) => c.severity === "blocking")) return { ok: false, conflicts };

  const sorted = [...refs].sort((a, b) => a.position - b.position);
  const priorities = sourcePriorities(sorted);
  // With no elements there is nothing to keep or check a result against (made from the words alone).
  const keepList = sorted.length ? input.keep : [];
  const preserve: Partial<Record<KeepElement, number>> = {};
  for (const element of keepList) preserve[element] = 100;

  const styleRef = sorted.find((r) => r.role === "style");
  const limitations = [
    "Kept elements are targets checked after generation, not guarantees.",
    "Reference fidelity is applied through prompt guidance; the image model has no numeric fidelity setting.",
  ];
  if (input.keep.includes("logo")) {
    limitations.push("Logo and text details may not be reproduced exactly.");
  }
  if (input.output.type === "audio") {
    limitations.push("Melody, vocals and lyrics are guided, not guaranteed; checks listen with AI. The source's tempo and key are measured when stable; the result's are not checked.");
    limitations.push(AUDIO_PACKAGE_NOTE);
  }
  if (input.output.type === "video") {
    limitations.push("Video checks look at a few frames: warping and shape changes are rated (motion stability), but not smoothness between frames. Softness and glitches are shown in the rating; nothing is made again automatically.");
    if (input.output.audio) limitations.push("Sound is generated by the model. Speech is listened to and garbled words are shown in the rating; music and sound effects are not checked.");
  }
  const preset = getPreset(input.preset);
  if (preset) limitations.push(...preset.unsupported);
  if (input.adFormat && input.output.type !== "audio") limitations.push(AD_FORMAT_NOTE);

  return {
    ok: true,
    blueprint: {
      version: 1,
      sources: sorted.map((r) => ({
        referenceId: r.id,
        role: r.role,
        position: r.position,
        media: r.media_type,
        priority: priorities.get(r.id),
      })),
      preserve,
      modify: input.change,
      create: input.add,
      texts: input.texts,
      instruction: input.instruction,
      fidelity: input.fidelity,
      threshold: input.threshold,
      camera: input.change.camera ? { direction: input.change.camera } : {},
      style: input.change.style ?? styleRef?.dna?.style ?? null,
      output: input.output,
      ...(preset ? { preset: preset.id } : {}),
      ...(input.adFormat && input.output.type !== "audio" ? { adFormat: input.adFormat } : {}),
      workflow: workflowFor(sorted, input.output.type),
      ...(input.campaign ? { campaign: input.campaign } : {}),
      ...(input.continueFromVersionId && input.output.type === "video" ? { continueFrom: { versionId: input.continueFromVersionId } } : {}),
      conflicts,
      validationPlan: validationPlanFor({ ...input, keep: keepList }, sorted),
      limitations,
    },
  };
}
