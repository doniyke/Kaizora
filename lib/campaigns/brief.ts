// The brief agent's prompt, what any brief — drafted by a model or edited by
// the brand — must look like before it's saved, and what the agent learns from
// what the brand did with its draft.
//
// How to write a good brief is in agents/campaigns/brief.md. This file holds
// what must hold whatever that says: the limits and the reply format.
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
  /** The brand kit's guidelines and colors (Enterprise workspace), when the brand has them. */
  guidelines?: string | null;
  colors?: readonly string[];
  /** How this brand's earlier posts did, best first (read back from the platforms). */
  performance?: readonly string[];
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

const FIELD_LABELS: Record<(typeof TEXT_FIELDS)[number] | (typeof LIST_FIELDS)[number], string> = {
  title: "Title",
  summary: "Summary",
  objective: "Objective",
  audience: "Audience",
  key_messages: "Key messages",
  mandatories: "Mandatories",
  dos: "Do's",
  donts: "Don'ts",
  hook_ideas: "Hook ideas",
};

/** Keeps a lesson, and the prompt that carries it, a known size. */
const LESSON_LIMITS = { quote: 140, changes: 5 };

/** The brand's own words on what a new draft should change. */
export const REDRAFT_NOTE_MAX = 500;

export interface BriefRedraft {
  note: string;
  draft: CampaignBrief;
}

/** What the model wrote, without the facts code fills in. */
function creativeParts(brief: CampaignBrief) {
  return {
    ...Object.fromEntries([...TEXT_FIELDS, ...LIST_FIELDS].map((field) => [field, brief[field]])),
    deliverables: brief.deliverables.map(({ title, notes }) => ({ title, notes })),
  };
}

export function buildBriefPrompt(context: BriefContext, lessons: string[] = [], redraft: BriefRedraft | null = null): string {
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
    brand?.guidelines ? `Brand guidelines (follow them; the creator must too): ${brand.guidelines}` : null,
    brand?.colors?.length ? `Brand colors: ${brand.colors.join(", ")}` : null,
    brand?.performance?.length
      ? `What performed best in this brand's earlier posts (lean toward what worked, never copy captions):\n${brand.performance.map((line) => `- ${line}`).join("\n")}`
      : null,
    "",
    "DELIVERABLES (write notes for each, in this order, using these exact titles)",
    ...pieces.map((piece, index) => {
      const shape = piece.format.aspect ? `, ${piece.format.aspect}` : "";
      const length = piece.format.maxSeconds && piece.format.modality !== "image"
        ? `, about ${piece.format.minSeconds ?? 5}–${piece.format.maxSeconds} s`
        : "";
      return `${index + 1}. ${piece.title} (${piece.format.modality}${shape}${length})`;
    }),
    ...(lessons.length > 0
      ? [
          "",
          "WHAT THIS BRAND DID WITH YOUR EARLIER DRAFTS (newest first)",
          "These show what this brand likes: tone, length, angle, what it cuts and what it adds. They come from earlier drafts, so never carry a product, offer, price, date, link or claim from them into this brief. If one clashes with anything else here, ignore the lesson.",
          ...lessons.map((lesson, index) => `${index + 1}. ${lesson}`),
        ]
      : []),
    ...(redraft
      ? [
          "",
          "REDRAFT",
          "The brand read your last draft and wants a new one. This is what it wants changed, in its own words:",
          `"${redraft.note}"`,
          "Make that change and keep what it didn't object to. Anything it says here counts as something the brand told you.",
          "YOUR LAST DRAFT",
          JSON.stringify(creativeParts(redraft.draft)),
        ]
      : []),
    "",
    "RULES",
    "- Stay inside what the brand told you. Never invent prices, discount codes, links, claims about results, or product facts.",
    "- If the brand didn't say something you'd need, leave it out rather than guess.",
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

function quoted(text: string): string {
  const clipped = text.length > LESSON_LIMITS.quote ? `${text.slice(0, LESSON_LIMITS.quote - 1).trimEnd()}…` : text;
  return `"${clipped}"`;
}

function sameText(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function textChange(label: string, before: string, after: string): string | null {
  if (sameText(before, after)) return null;
  if (!before.trim()) return `${label}: the brand added ${quoted(after)}.`;
  if (!after.trim()) return `${label}: the brand removed ${quoted(before)}.`;
  return `${label}: you wrote ${quoted(before)} and the brand changed it to ${quoted(after)}.`;
}

/**
 * What the brand changed in the agent's draft, one line per field. Only the
 * creative fields count: the timeline, usage and disclosure are filled in by
 * code, and a deliverable added or dropped from the plan isn't a comment on
 * the writing.
 */
export function briefChanges(draft: CampaignBrief, final: CampaignBrief): string[] {
  const changes: string[] = [];
  for (const field of TEXT_FIELDS) {
    const change = textChange(FIELD_LABELS[field], draft[field], final[field]);
    if (change) changes.push(change);
  }
  for (const field of LIST_FIELDS) {
    const missingFrom = (list: string[], other: string[]) => list.filter((item) => !other.some((entry) => sameText(item, entry)));
    const added = missingFrom(final[field], draft[field]);
    const removed = missingFrom(draft[field], final[field]);
    const parts = [
      added.length > 0 ? `the brand added ${added.map(quoted).join(", ")}` : null,
      removed.length > 0 ? `the brand removed ${removed.map(quoted).join(", ")}` : null,
    ].filter(Boolean);
    if (parts.length > 0) changes.push(`${FIELD_LABELS[field]}: ${parts.join("; ")}.`);
  }
  const kept = new Map(final.deliverables.map((piece) => [piece.title, piece.notes]));
  for (const piece of draft.deliverables) {
    const notes = kept.get(piece.title);
    if (notes === undefined) continue;
    const change = textChange(`Notes for ${piece.title}`, piece.notes, notes);
    if (change) changes.push(change);
  }
  return changes;
}

/** What the agent should remember about one of its drafts, once the brand has decided. */
export function briefLesson(
  campaignName: string,
  draft: CampaignBrief,
  final: CampaignBrief,
  rejection: { note: string | null } | null,
): { outcome: "approved" | "edited" | "rejected"; lesson: string } {
  const changes = briefChanges(draft, final);
  const shown = changes.slice(0, LESSON_LIMITS.changes).map((change) => `\n- ${change}`);
  if (changes.length > shown.length) shown.push(`\n- And ${changes.length - shown.length} more changes.`);
  const lines = shown.join("");

  if (rejection) {
    const said = rejection.note ? ` It said: "${rejection.note}"` : "";
    return {
      outcome: "rejected",
      lesson: `On "${campaignName}" the brand threw out your draft and asked for a new one.${said} Its summary was ${quoted(draft.summary)}.${lines}`,
    };
  }
  if (changes.length > 0) {
    return { outcome: "edited", lesson: `On "${campaignName}" the brand changed your draft before approving it:${lines}` };
  }
  return {
    outcome: "approved",
    lesson: `On "${campaignName}" the brand approved your draft as written. Its summary was ${quoted(draft.summary)}.`,
  };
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
