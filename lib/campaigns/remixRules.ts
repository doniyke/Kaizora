// What a campaign asks the Remix Studio agent to make, and how the studio's
// answer is read back. The studio's own limits (assets per request, spend
// limits, clip lengths, shapes) come from its rule files, so the two can't
// drift apart.
//
// Pure — the node:test suite loads this file directly.

import type { CampaignBrief } from "./brief.ts";
import { expandPlan, type DeliverableFormat, type DeliverableModality, type PlannedDeliverable } from "./catalog.ts";
import { AUTO_SPEND_CHOICES, AUTO_SPEND_DEFAULT } from "../remix/agentChatRules.ts";
import { IMAGE_ASPECT_RATIOS, INSTRUCTION_MAX, LONG_VIDEO_DURATIONS, VIDEO_ASPECT_RATIOS, VIDEO_DURATIONS } from "../remix/blueprintRules.ts";
import { INTAKE_MAX_ASSETS } from "../remix/intakeRules.ts";

/**
 * Who makes a campaign's work: a hired creator, the Remix Studio agent for the brand, or the brand's
 * own team in-house (a teammate uploads each piece; Charles 2026-12-04, internal teams).
 */
export type ProductionMode = "creator" | "agent" | "team";

export function productionOf(campaign: { production?: string | null }): ProductionMode {
  return campaign.production === "agent" || campaign.production === "team" ? campaign.production : "creator";
}

/**
 * The brand made it itself (its agent or its team): no creator to pay or to protect with a watermark,
 * and the work is the brand's for good.
 */
export function brandMade(campaign: { production?: string | null }): boolean {
  return productionOf(campaign) !== "creator";
}

export const REMIX_MAX_ASSETS = INTAKE_MAX_ASSETS;
export const REMIX_SPEND_CHOICES: readonly number[] = AUTO_SPEND_CHOICES;
export const REMIX_SPEND_DEFAULT = AUTO_SPEND_DEFAULT;
/** What the studio keeps whole in a plan, and the campaign's request box (Charles 2026-11-17: "Adjust prompt boxes to 6,000"). */
export const REMIX_INSTRUCTION_MAX = INSTRUCTION_MAX;

/** Clip lengths the studio always offers; longer ones exist only once the superadmin prices them. */
const CLIP_SECONDS = VIDEO_DURATIONS.filter((seconds) => !(LONG_VIDEO_DURATIONS as readonly number[]).includes(seconds));
export const REMIX_MAX_CLIP_SECONDS = Math.max(...CLIP_SECONDS);

export type RemixRunStatus = "working" | "needs_approval" | "needs_input" | "ready" | "submitted" | "failed";

/** Runs the studio may still move on by itself. */
export const OPEN_RUN_STATUSES: RemixRunStatus[] = ["working", "needs_approval", "needs_input"];

export function spendLimitFrom(value: unknown): number {
  const credits = Number(value);
  return REMIX_SPEND_CHOICES.includes(credits) ? credits : REMIX_SPEND_DEFAULT;
}

/** Why the agent can't make this format, or null when it can. */
export function remixFormatProblem(format: Pick<DeliverableFormat, "label" | "modality" | "minSeconds">): string | null {
  if (format.modality === "audio") {
    return `${format.label} is audio. For campaigns the agent makes photos and video clips.`;
  }
  if (format.modality === "video" && (format.minSeconds ?? 0) > REMIX_MAX_CLIP_SECONDS) {
    return `${format.label} needs at least ${format.minSeconds} seconds. The agent makes clips up to ${REMIX_MAX_CLIP_SECONDS} seconds.`;
  }
  return null;
}

/** The first piece of a plan the agent can't make, or null when it can make all of it. */
export function planRemixProblem(plan: PlannedDeliverable[]): string | null {
  for (const piece of expandPlan(plan)) {
    const problem = remixFormatProblem(piece.format);
    if (problem) return problem;
  }
  return null;
}

export interface RemixPrefs {
  type: "image" | "video";
  aspectRatio?: string;
  duration?: number;
}

/**
 * Type, shape and length set by hand for the studio agent, from what the
 * deliverable has to be. Length only when the format needs more than the
 * shortest clip; otherwise the agent chooses (a longer clip costs more).
 */
export function remixPrefs(deliverable: {
  modality: DeliverableModality;
  aspect: string | null;
  min_seconds: number | null;
}): RemixPrefs | null {
  if (deliverable.modality === "audio") return null;
  const prefs: RemixPrefs = { type: deliverable.modality };
  const shapes: readonly string[] = deliverable.modality === "video" ? VIDEO_ASPECT_RATIOS : IMAGE_ASPECT_RATIOS;
  if (deliverable.aspect && shapes.includes(deliverable.aspect)) prefs.aspectRatio = deliverable.aspect;
  if (deliverable.modality === "video") {
    const shortest = CLIP_SECONDS.find((seconds) => seconds >= (deliverable.min_seconds ?? 0));
    if (shortest && shortest > CLIP_SECONDS[0]) prefs.duration = shortest;
  }
  return prefs;
}

/**
 * Built on someone else's work: a brand can't be given it as the creator's
 * own, and a brand's agent can't call it the brand's own.
 */
export function isBorrowedAsset(
  asset: { upstream_royalty_required?: boolean | null; root_creator_id?: string | null; origin_creator_id?: string | null },
  userId: string,
): boolean {
  return (
    asset.upstream_royalty_required === true ||
    Boolean(asset.root_creator_id && asset.root_creator_id !== userId) ||
    Boolean(asset.origin_creator_id && asset.origin_creator_id !== userId)
  );
}

const oneLine = (value: string | null | undefined, max: number): string =>
  (value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

const listLine = (label: string, items: string[] | undefined, max: number): string | null => {
  const text = oneLine((items ?? []).map((item) => item.trim()).filter(Boolean).join("; "), max);
  return text ? `${label}: ${text}` : null;
};

function shapeOf(deliverable: InstructionDeliverable): string {
  if (deliverable.modality === "image") return deliverable.aspect ? `a ${deliverable.aspect} photo` : "a photo";
  if (deliverable.modality === "audio") return "an audio track";
  const min = deliverable.min_seconds ?? CLIP_SECONDS[0];
  const max = Math.min(deliverable.max_seconds ?? REMIX_MAX_CLIP_SECONDS, REMIX_MAX_CLIP_SECONDS);
  const length = max > min ? `${min}–${max} seconds` : `${min} seconds`;
  return `a ${deliverable.aspect ? `${deliverable.aspect} ` : ""}video, ${length}`;
}

/** A saved element picked for the piece, with what its pictures show (their analysis). */
export interface InstructionElement {
  name: string;
  kind: string;
  face?: string;
  hair?: string;
  build?: string;
  wardrobe?: string[];
  accessories?: string[];
  subject?: string;
}

/**
 * Who and what is in the piece, by name, with the look and clothes to keep in every shot (Charles
 * 2026-11-16: "the prompt coming over from campaigns needs more detail to keep character and
 * clothing consistent"). Null when no saved element was picked.
 */
export function elementsBlock(elements: readonly InstructionElement[]): string | null {
  if (elements.length === 0) return null;
  const lines = elements.slice(0, 8).map((e) => {
    const name = oneLine(e.name, 60);
    const look = [
      e.face ? `face ${oneLine(e.face, 120)}` : null,
      e.hair ? `hair ${oneLine(e.hair, 100)}` : null,
      e.build ? `build ${oneLine(e.build, 60)}` : null,
      e.wardrobe?.length ? `wears ${oneLine(e.wardrobe.join(", "), 220)}` : null,
      e.accessories?.length ? `with ${oneLine(e.accessories.join(", "), 120)}` : null,
    ].filter(Boolean);
    const what = look.length ? look.join("; ") : oneLine(e.subject, 200);
    return `- ${name} (${oneLine(e.kind, 20)})${what ? `: ${what}` : ""}`;
  });
  const people = elements.some((e) => e.kind === "character");
  const products = elements.some((e) => e.kind === "product");
  return [
    "Who and what is in it (the picked elements; their pictures are the source of truth):",
    ...lines,
    people
      ? "Keep each person identical in every shot: the same face, hair and body, and exactly the clothes and accessories in their pictures (each garment, colour, fit and detail). Never change, swap or add clothes unless asked."
      : null,
    products ? "Keep each product exactly as in its pictures: shape, colour, label, logo and details." : null,
  ]
    .filter(Boolean)
    .join("\n");
}

/** A creator's own instruction with the picked elements added, while it fits. */
export function withElements(instruction: string, elements: readonly InstructionElement[]): string {
  const block = elementsBlock(elements);
  if (!block || instruction.includes(block)) return instruction.slice(0, REMIX_INSTRUCTION_MAX);
  const joined = `${instruction}\n\n${block}`;
  return joined.length <= REMIX_INSTRUCTION_MAX ? joined : instruction.slice(0, REMIX_INSTRUCTION_MAX);
}

export interface InstructionDeliverable {
  title: string;
  modality: DeliverableModality;
  aspect: string | null;
  min_seconds: number | null;
  max_seconds: number | null;
  notes: string | null;
}

/**
 * The request the studio agent gets for one deliverable: what to make and in
 * what shape first, then as much of the brief as fits the studio's limit.
 */
export function remixInstruction(input: {
  campaignName: string;
  brandName: string | null;
  product: string | null;
  brief: Pick<CampaignBrief, "summary" | "key_messages" | "mandatories" | "donts"> | null;
  deliverable: InstructionDeliverable;
  /** The saved elements picked for it: named, with the look and clothes to keep. */
  elements?: readonly InstructionElement[];
}): string {
  const { deliverable, brief } = input;
  const who = input.brandName ? `${oneLine(input.brandName, 80)}'s campaign` : "the campaign";
  const piece = oneLine(deliverable.notes, 500);
  // Always sent: what it is, and that the source files are the product as it is.
  const head = [
    `Make "${oneLine(deliverable.title, 80)}" for ${who} "${oneLine(input.campaignName, 120)}": ${shapeOf(deliverable)}.`,
    "Use the attached files as the source. Keep the product, any people and any logo exactly as they are in them.",
    piece ? `This piece: ${piece}` : null,
    elementsBlock(input.elements ?? []),
  ].filter(Boolean) as string[];
  // Added in this order while there's room.
  const more = [
    brief?.summary ? `Brief: ${oneLine(brief.summary, 500)}` : null,
    listLine("Key messages", brief?.key_messages, 300),
    listLine("Must include", brief?.mandatories, 300),
    listLine("Avoid", brief?.donts, 300),
    input.product ? `About the product: ${oneLine(input.product, 300)}` : null,
  ].filter(Boolean) as string[];

  let text = head.join("\n");
  for (const line of more) {
    if (text.length + 1 + line.length > REMIX_INSTRUCTION_MAX) break;
    text += `\n${line}`;
  }
  return text.slice(0, REMIX_INSTRUCTION_MAX);
}

/** What the agent is told when the brand asks for changes to a version it made. */
export function revisionInstruction(deliverableTitle: string, notes: string): string {
  return `Changes asked for on "${oneLine(deliverableTitle, 80)}": ${notes.trim()}\nMake a new version of the selected result with these changes only. Keep everything else as it is.`.slice(
    0,
    REMIX_INSTRUCTION_MAX,
  );
}

/** A run's status from what the studio's intake answered. */
export function runStatusForOutcome(outcome: "started" | "needs_approval" | "no_action"): RemixRunStatus {
  return outcome === "started" ? "working" : outcome === "needs_approval" ? "needs_approval" : "needs_input";
}

/** Where a studio job stands, as far as a campaign cares. */
export function jobProgress(status: string | null | undefined): "working" | "done" | "failed" {
  if (status === "done") return "done";
  if (status === "failed" || status === "cancelled") return "failed";
  return "working";
}

/** The line shown when the agent priced the work above the limit (or the balance). */
export function approvalDetail(cards: Array<{ credits?: number; auto?: { note?: string } | null }>, spendLimit: number): string {
  const credits = cards.reduce((sum, card) => sum + (Number(card.credits) || 0), 0);
  // Within the limit but it still didn't start: the studio says why (usually the balance).
  const reason = cards.map((card) => card.auto?.note).find(Boolean);
  if (credits > 0 && credits <= spendLimit && reason) return `It didn't start: ${oneLine(reason, 200)}`;
  return credits > 0
    ? `The agent priced this at up to ${credits} credits, above the ${spendLimit}-credit limit. Approve it in the Remix Studio, or send it again with a higher limit.`
    : "The agent has a price waiting for your approval in the Remix Studio.";
}
