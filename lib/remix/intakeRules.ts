// Automated requests into the Remix Studio (Charles 2026-11-10: "make sure the
// remix studio is setup to receive automated requests from the campaigns,
// decision layer, or the agent of a user who just purchased an asset").
// One request shape for all three; the Kaizora Agent then does the work by
// itself within the spend limit. Pure (no server imports).
import { z } from "zod";
import { QUALITY_TIERS } from "./modelCatalog.ts";
import { AUTO_SPEND_DEFAULT, AUTO_SPEND_MAX, MAX_MESSAGE_CHARS, handOffRequest } from "./agentChatRules.ts";

export const INTAKE_ORIGINS = ["campaign", "decision_layer", "purchase"] as const;
export type IntakeOrigin = (typeof INTAKE_ORIGINS)[number];

/** Vault assets one request can bring (the project limit still applies). */
export const INTAKE_MAX_ASSETS = 6;
/** Saved elements (Elements library: a character, product, outfit, place) one request can bring. */
export const INTAKE_MAX_SUBJECTS = 4;
/** The same request sent again within this time returns the first project instead of a second one. */
export const INTAKE_REPEAT_WINDOW_MS = 10 * 60 * 1000;

const UUID = z.string().uuid();

export const intakeSchema = z
  .object({
    /** Who is sending it. Recorded in the log; the rules are the same for all. */
    origin: z.enum(INTAKE_ORIGINS),
    /** Vault assets (owned, or bought with a Commercial / Royalty-Free licence). Rights are checked for each. */
    assetIds: z.array(UUID).min(1).max(INTAKE_MAX_ASSETS).optional(),
    /**
     * Saved elements from the creator's Elements library, every picture of each added (Charles
     * 2026-11-16: "I don't have access to all my elements when I'm trying to setup campaigns").
     */
    subjectIds: z.array(UUID).min(1).max(INTAKE_MAX_SUBJECTS).optional(),
    /** The Decision Layer hand-off, same fields as the `kaizora_remix_session` it already writes. */
    decisionLayer: z
      .object({
        uploadedAssets: z.unknown(),
        firstPrompt: z.unknown().optional(),
        remixPlan: z.unknown().optional(),
        remakeBrief: z.unknown().optional(),
        suggestedPrice: z.unknown().optional(),
        evaluation: z.unknown().optional(),
      })
      .optional(),
    /** Decision Layer files are the creator's own uploads: they must have confirmed their rights. */
    rightsConfirmed: z.boolean().optional(),
    /** What to make or fix, in plain words. */
    instruction: z.string().trim().min(1).max(MAX_MESSAGE_CHARS).optional(),
    title: z.string().trim().min(1).max(200).optional(),
    /** Credits the agent may spend by itself for this request (0 = only price it). */
    autoSpendLimit: z.number().int().min(0).max(AUTO_SPEND_MAX).optional(),
    quality: z.enum(QUALITY_TIERS).optional(),
    prefs: z
      .object({
        type: z.enum(["image", "video"]).optional(),
        aspectRatio: z.string().regex(/^\d{1,2}:\d{1,2}$/).optional(),
        duration: z.number().int().min(1).max(60).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine((v) => Boolean(v.assetIds || v.subjectIds) !== Boolean(v.decisionLayer), { message: "Send assetIds and/or subjectIds, or decisionLayer." })
  .refine((v) => !v.decisionLayer || v.rightsConfirmed === true, { message: "rightsConfirmed must be true for Decision Layer files." })
  .refine((v) => Boolean(v.decisionLayer) || Boolean(v.instruction), { message: "instruction is required with assetIds." });

export type IntakeInput = z.infer<typeof intakeSchema>;

/** The project source an intake request is stored as (the table knows these three only). */
export const intakeProjectSource = (input: IntakeInput): "library" | "decision_layer" | "upload" =>
  input.decisionLayer ? "decision_layer" : input.assetIds?.length ? "library" : "upload";

/** The message the agent receives. */
export function intakeMessage(input: IntakeInput): string {
  if (input.instruction) return input.instruction;
  const text = (v: unknown) => (typeof v === "string" ? v.slice(0, MAX_MESSAGE_CHARS) : null);
  return handOffRequest(text(input.decisionLayer?.remixPlan), text(input.decisionLayer?.firstPrompt), text(input.decisionLayer?.remakeBrief));
}

export const intakeSpendLimit = (input: IntakeInput): number => input.autoSpendLimit ?? AUTO_SPEND_DEFAULT;

export const uniqueAssetIds = (ids: string[]): string[] => Array.from(new Set(ids.map((id) => id.toLowerCase())));

export type IntakeOutcome = "started" | "needs_approval" | "no_action";

/** What happened, for the caller: a job started, a price is waiting for a click, or the agent only answered. */
export function intakeOutcome(job: unknown, actions: unknown[]): IntakeOutcome {
  if (job) return "started";
  return actions.length ? "needs_approval" : "no_action";
}
