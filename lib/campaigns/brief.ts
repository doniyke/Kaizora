// The brief agent's prompt, and what any brief — drafted by a model or
// edited by the brand — must look like before it's saved.
//
// The model writes the creative parts. The facts that bind both sides (what
// is delivered, by when, the rights, how many rounds of changes) are filled
// in by code from the campaign, so a brief can never promise something the
// quote didn't price.
//
// Pure — the node:test suite loads this file directly.

import {
  expandPlan,
  GOALS,
  NICHES,
  rightsSummary,
  type CampaignGoal,
  type PlannedDeliverable,
  type RightsTerms,
} from "./catalog.ts";

export interface BriefDeliverable {
  title: string;
  format: string;
  notes: string;
}

export interface CampaignBrief {
  title: string;
  summary: string;
  objective: string;
  audience: string;
  key_messages: string[];
  mandatories: string[];
  dos: string[];
  donts: string[];
  hook_ideas: string[];
  deliverables: BriefDeliverable[];
  timeline: string;
  usage: string;
  disclosure: string;
}

export interface BriefBrand {
  name: string;
  website: string | null;
  industry: string | null;
  description: string | null;
  audience: string | null;
  voice: string | null;
}

export interface BriefContext {
  name: string;
  goal: CampaignGoal;
  product: string | null;
  notes: string | null;
  niches: string[];
  plan: PlannedDeliverable[];
  due_date: string | null;
  revisions_included: number;
  rights: RightsTerms;
  brand: BriefBrand | null;
}

const LIST_FIELDS = ["key_messages", "mandatories", "dos", "donts", "hook_ideas"] as const;
const TEXT_FIELDS = ["title", "summary", "objective", "audience"] as const;

const LIMITS = {
  title: 120,
  summary: 900,
  objective: 400,
  audience: 500,
  listItem: 300,
  listItems: 8,
  notes: 600,
};

export function buildBriefPrompt(context: BriefContext): string {
  const pieces = expandPlan(context.plan);
  const brand = context.brand;
  const lines = [
    "You are KAIZORA's brief agent. Write a creative brief a content creator can work from, for the campaign below.",
    "",
    "CAMPAIGN",
    `Name: ${context.name}`,
    `Goal: ${GOALS[context.goal].label} — ${GOALS[context.goal].hint}`,
    context.product ? `What is being promoted: ${context.product}` : null,
    context.notes ? `What the brand also said: ${context.notes}` : null,
    context.niches.length > 0 ? `Creator niches wanted: ${context.niches.map((key) => NICHES[key] ?? key).join(", ")}` : null,
    "",
    "BRAND",
    brand ? `Name: ${brand.name}` : "Name: not given",
    brand?.website ? `Website: ${brand.website}` : null,
    brand?.industry ? `Industry: ${brand.industry}` : null,
    brand?.description ? `About: ${brand.description}` : null,
    brand?.audience ? `Audience: ${brand.audience}` : null,
    brand?.voice ? `Voice: ${brand.voice}` : null,
    "",
    "DELIVERABLES (write notes for each, in this order, using these exact titles)",
    ...pieces.map((piece, index) => {
      const shape = piece.format.aspect ? `, ${piece.format.aspect}` : "";
      const length = piece.format.maxSeconds && piece.format.modality !== "image"
        ? `, about ${piece.format.minSeconds ?? 5}–${piece.format.maxSeconds} s`
        : "";
      return `${index + 1}. ${piece.title} (${piece.format.modality}${shape}${length})`;
    }),
    "",
    "RULES",
    "- Write for the creator: specific, visual, and short. No marketing filler.",
    "- Stay inside what the brand told you. Never invent prices, discount codes, links, claims about results, or product facts.",
    "- If the brand didn't say something you'd need, leave it out rather than guess.",
    "- Hook ideas are openings for the first two seconds, one sentence each.",
    "- American English.",
    "",
    "Reply with only this JSON:",
    `{
  "title": "short campaign title for the creator",
  "summary": "2-3 sentences: what this campaign is and the feeling it should leave",
  "objective": "one sentence: what success looks like",
  "audience": "who the content is for, in plain words",
  "key_messages": ["2-4 things the content must get across"],
  "mandatories": ["things that must appear or be said, only if the brand gave them"],
  "dos": ["3-5 creative do's"],
  "donts": ["3-5 don'ts"],
  "hook_ideas": ["3 opening hooks"],
  "deliverables": [{"title": "exact title from the list", "notes": "what this piece should show, 1-3 sentences"}]
}`,
  ];
  return lines.filter((line) => line !== null).join("\n");
}

/** The facts code fills in, whatever the model wrote. */
export function briefFacts(context: Pick<BriefContext, "due_date" | "revisions_included" | "rights">): Pick<
  CampaignBrief,
  "timeline" | "usage" | "disclosure"
> {
  const due = context.due_date ? formatDate(context.due_date) : null;
  const rounds = context.revisions_included;
  return {
    timeline: [
      due ? `Final files due ${due}.` : "Final files due on the date agreed with the brand.",
      rounds === 0
        ? "No rounds of changes are included."
        : `${rounds} round${rounds === 1 ? "" : "s"} of changes included.`,
    ].join(" "),
    usage: rightsSummary(context.rights),
    disclosure:
      "The brand posts the content on its own accounts. If you also share it on yours, label it as a paid partnership (#ad) as the platform requires.",
  };
}

/** A brief from whatever the model returned, shaped to the campaign's own deliverables. */
export function normalizeBrief(raw: unknown, context: BriefContext): CampaignBrief {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const pieces = expandPlan(context.plan);
  const notesByTitle = new Map<string, string>();
  const notesInOrder: string[] = [];
  for (const row of Array.isArray(input.deliverables) ? input.deliverables : []) {
    const title = cleanText((row as { title?: unknown })?.title, LIMITS.title);
    const notes = cleanText((row as { notes?: unknown })?.notes, LIMITS.notes);
    notesInOrder.push(notes);
    if (title) notesByTitle.set(title.toLowerCase(), notes);
  }

  return {
    title: cleanText(input.title, LIMITS.title) || context.name,
    summary: cleanText(input.summary, LIMITS.summary),
    objective: cleanText(input.objective, LIMITS.objective) || GOALS[context.goal].hint,
    audience: cleanText(input.audience, LIMITS.audience) || context.brand?.audience || "",
    key_messages: cleanList(input.key_messages),
    mandatories: cleanList(input.mandatories),
    dos: cleanList(input.dos),
    donts: cleanList(input.donts),
    hook_ideas: cleanList(input.hook_ideas),
    deliverables: pieces.map((piece, index) => ({
      title: piece.title,
      format: piece.format.key,
      notes: notesByTitle.get(piece.title.toLowerCase()) ?? notesInOrder[index] ?? "",
    })),
    ...briefFacts(context),
  };
}

/**
 * The brand's edits applied to the saved brief. Only the creative fields can
 * change; the deliverables keep their titles and formats and only take notes.
 */
export function applyBriefEdits(current: CampaignBrief, edits: unknown, context: BriefContext): CampaignBrief {
  const input = (edits && typeof edits === "object" ? edits : {}) as Record<string, unknown>;
  const next: CampaignBrief = { ...current };

  for (const field of TEXT_FIELDS) {
    if (input[field] !== undefined) next[field] = cleanText(input[field], LIMITS[field]);
  }
  if (!next.title) next.title = context.name;
  for (const field of LIST_FIELDS) {
    if (input[field] !== undefined) next[field] = cleanList(input[field]);
  }

  if (Array.isArray(input.deliverables)) {
    const notes = new Map<string, string>();
    input.deliverables.forEach((row, index) => {
      const title = cleanText((row as { title?: unknown })?.title, LIMITS.title) || current.deliverables[index]?.title;
      if (title) notes.set(title, cleanText((row as { notes?: unknown })?.notes, LIMITS.notes));
    });
    next.deliverables = current.deliverables.map((piece) => ({
      ...piece,
      notes: notes.has(piece.title) ? notes.get(piece.title)! : piece.notes,
    }));
  }

  return { ...next, ...briefFacts(context) };
}

/** True when the brief has what a creator needs to start. */
export function briefIsComplete(brief: CampaignBrief | null): boolean {
  return Boolean(brief && brief.summary.trim() && brief.deliverables.length > 0);
}

export function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);
}

export function cleanList(value: unknown): string[] {
  const items = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split("\n")
      : [];
  return items
    .map((item) => cleanText(item, LIMITS.listItem).replace(/^[-•*]\s*/, ""))
    .filter(Boolean)
    .slice(0, LIMITS.listItems);
}

function formatDate(isoDate: string): string {
  const parsed = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}
