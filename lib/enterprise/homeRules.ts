// The Enterprise home (Charles 2026-11-30: "Ask yourself what the agencies or brands would want to see or have
// access to on the home page"; "All I've seen is cards and forms"; "I had no confidence that the best creators
// for my brief would be found… or that there really was an agent to agent relationship"). It answers three
// questions at a glance: where each campaign is, what is waiting on this person, and who is working on it now.
//
// Pure — the node:test suite loads this file directly.

import { CAMPAIGN_STATUS, STAGES, type CampaignStage, type CampaignStatus } from "../campaigns/catalog.ts";
import { can, type WorkspaceRole } from "./teamRules.ts";

export const CLOSED_STATUSES: ReadonlySet<CampaignStatus> = new Set(["completed", "cancelled"]);

export interface HomePermissions {
  /** Start and run campaigns: owner, admin, producer. */
  edit: boolean;
  /** Decide approval steps: owner, admin, reviewer. */
  approve: boolean;
  /** Team, security and settings: owner, admin. */
  manage: boolean;
}

export function homePermissions(role: WorkspaceRole): HomePermissions {
  return { edit: can(role, "edit"), approve: can(role, "approve"), manage: can(role, "manage") };
}

// ── Milestones ──────────────────────────────────────────────────────────────

export type MilestoneState = "done" | "current" | "next";

export interface Milestone {
  key: CampaignStage;
  label: string;
  state: MilestoneState;
}

/**
 * The five milestones every campaign passes (brief, creator, production, delivery, posting) and where this
 * one is. An agent-made campaign has the Remix Studio agent where a creator would be; an in-house one, the team.
 */
export type Production = "creator" | "agent" | "team";

export function milestones(status: CampaignStatus, production: Production = "creator"): Milestone[] {
  const stage = CAMPAIGN_STATUS[status]?.stage ?? null;
  const at = stage ? STAGES.findIndex((s) => s.key === stage) : -1;
  const finished = status === "completed";
  return STAGES.map((s, index) => ({
    key: s.key,
    label: s.key === "creators" && production === "agent" ? "Studio agent" : s.key === "creators" && production === "team" ? "In-house" : s.label,
    state: finished || (at >= 0 && index < at) ? "done" : index === at ? "current" : "next",
  }));
}

// ── Who has the next move ───────────────────────────────────────────────────

export interface HomeCampaign {
  id: string;
  name: string;
  brand: string | null;
  status: CampaignStatus;
  /** "no_candidates": matching found nobody who fits. */
  status_detail?: string | null;
  production: Production;
  due_date: string | null;
  pieces: { total: number; approved: number; review: number };
  created_at: string;
}

export type NextMove =
  | { who: "you"; text: string; cta: string }
  | { who: "agent"; actor: string; text: string }
  | { who: "creator"; text: string }
  | { who: "team"; text: string }
  | { who: "done"; text: string };

const piecesWord = (n: number) => `${n} ${n === 1 ? "piece" : "pieces"}`;

/** The next move on a campaign: the person's, an agent's or the creator's, in plain words. */
export function nextMove(c: Pick<HomeCampaign, "status" | "status_detail" | "production" | "pieces">): NextMove {
  const review = c.pieces.review;
  if (review > 0 && (c.status === "in_production" || c.status === "delivered")) {
    return { who: "you", text: `${piecesWord(review)} delivered and waiting for your review.`, cta: `Review ${piecesWord(review)}` };
  }
  switch (c.status) {
    case "drafting_brief":
      return { who: "agent", actor: "Brief agent", text: "is writing the brief from your brand kit." };
    case "brief_review":
      return { who: "you", text: "The brief is ready. Approve it and the agents start finding creators.", cta: "Approve the brief" };
    case "matching":
      // Nobody fits: not something to wait on. The campaign page says why and what would change it.
      if (c.status_detail === "no_candidates" && c.production === "creator") {
        return { who: "you", text: "No creator fits yet. The matching agent looks again every day; see why and what would change it.", cta: "See why" };
      }
      return c.production === "agent"
        ? { who: "agent", actor: "Remix Studio agent", text: "is getting ready to make the pieces." }
        : { who: "agent", actor: "Matching agent", text: "is finding creators and agreeing prices with their agents." };
    case "choosing":
      return { who: "you", text: "The agents agreed prices with the best creators. Pick one.", cta: "Pick a creator" };
    case "awaiting_creator":
      return { who: "creator", text: "The creator you picked is confirming the job." };
    case "awaiting_payment":
      return { who: "you", text: "The creator confirmed. Pay to start production.", cta: "Pay and start" };
    case "in_production":
      return c.production === "agent"
        ? { who: "agent", actor: "Remix Studio agent", text: `is making the pieces: ${c.pieces.approved} of ${c.pieces.total} approved.` }
        : c.production === "team"
        ? { who: "team", text: `Your team is making the pieces in-house: ${c.pieces.approved} of ${c.pieces.total} approved.` }
        : { who: "creator", text: `The creator is making the pieces: ${c.pieces.approved} of ${c.pieces.total} approved.` };
    case "delivering":
      return c.production === "creator"
        ? { who: "agent", actor: "Delivery agent", text: "is releasing the files and the creator's payment." }
        : { who: "agent", actor: "Delivery agent", text: "is unlocking the original files." };
    case "delivered":
      return { who: "you", text: "Delivered. Check the posting plan.", cta: "Open posting" };
    case "completed":
      return { who: "done", text: "Done: delivered and posted." };
    case "cancelled":
      return { who: "done", text: "Cancelled." };
  }
}

// ── What needs this person ──────────────────────────────────────────────────

export interface ApprovalWaiting {
  id: string;
  title: string;
  client_name: string | null;
  campaign_name: string | null;
  step_name: string | null;
  files: number;
  updated_at: string;
}

export interface NeedsYouItem {
  key: string;
  kind: "campaign" | "approval" | "message";
  title: string;
  detail: string;
  href: string;
  cta: string;
  /** A campaign's due date (YYYY-MM-DD), labeled where it's shown, in the viewer's own time zone. */
  due_date: string | null;
}

const DAY = 86_400_000;

/** Whole days from now to the end of the due date: 0 on the day, negative once it has passed. */
export function daysLeft(date: string | null, now: number): number | null {
  if (!date) return null;
  const end = Date.parse(`${date}T23:59:59`);
  if (!Number.isFinite(end)) return null;
  return Math.floor((end - now) / DAY);
}

export function dueLabel(date: string | null, now: number): string | null {
  const days = daysLeft(date, now);
  if (days === null) return null;
  if (days < 0) return "overdue";
  if (days === 0) return "due today";
  if (days === 1) return "due tomorrow";
  return `due in ${days} days`;
}

/**
 * Everything waiting on this person, most urgent first: campaign moves for those who run campaigns
 * (owner, admin, producer), approval steps for those who decide them. Viewers act on nothing.
 * Order: campaigns with a due date (soonest first, overdue at the top), then approvals (longest
 * waiting first), then campaigns without a date (oldest first).
 */
export function needsYou(
  campaigns: readonly HomeCampaign[],
  approvals: readonly ApprovalWaiting[],
  permissions: HomePermissions,
  now: number,
  thread?: { notes: readonly ThreadNote[]; viewerId: string },
): NeedsYouItem[] {
  const items: Array<{ item: NeedsYouItem; group: number; order: number }> = [];
  // Messages waiting on this person come right after the dated campaigns: someone is waiting for an answer.
  if (thread) {
    for (const { item, at } of threadToDos(thread.notes, thread.viewerId, permissions, now)) {
      items.push({ item, group: 0.5, order: Date.parse(at) });
    }
  }
  if (permissions.edit) {
    for (const c of campaigns) {
      if (CLOSED_STATUSES.has(c.status)) continue;
      const move = nextMove(c);
      if (move.who !== "you") continue;
      const days = daysLeft(c.due_date, now);
      items.push({
        item: {
          key: `campaign:${c.id}`,
          kind: "campaign",
          title: c.name,
          detail: [c.brand, move.text].filter(Boolean).join(" · "),
          href: `/campaigns/${c.id}`,
          cta: move.cta,
          due_date: c.due_date,
        },
        group: days === null ? 2 : 0,
        order: days ?? Date.parse(c.created_at),
      });
    }
  }
  if (permissions.approve) {
    for (const a of approvals) {
      const files = `${a.files} ${a.files === 1 ? "file" : "files"}`;
      items.push({
        item: {
          key: `approval:${a.id}`,
          kind: "approval",
          title: a.title,
          detail: [a.client_name, a.campaign_name, a.step_name ? `Step: ${a.step_name}` : null, files].filter(Boolean).join(" · "),
          href: `/agency/approvals/${a.id}`,
          cta: "Review and decide",
          due_date: null,
        },
        group: 1,
        order: Date.parse(a.updated_at),
      });
    }
  }
  return items.sort((a, b) => a.group - b.group || a.order - b.order).map(({ item }) => item);
}

// ── Campaign threads ────────────────────────────────────────────────────────

/** A message in a campaign's thread (lib/campaigns/thread.ts), as the home reads it. */
export interface ThreadNote {
  id: string;
  campaign_id: string;
  campaign_name: string;
  from: "team" | "creator";
  author_id: string | null;
  author: string;
  text: string;
  mentions: string[];
  team_only: boolean;
  at: string;
}

/** How long an unanswered message stays on the to-do list. */
export const THREAD_TODO_DAYS = 7;

const preview = (text: string) => (text.length > 90 ? `${text.slice(0, 87)}…` : text);

/**
 * The thread's part of the to-do list: someone @mentioned you and you haven't written in that thread
 * since; and, for those who run campaigns, a creator who wrote last and is waiting for the team's reply.
 * Only the last week counts. One item of each kind per campaign, the oldest waiting first.
 */
export function threadToDos(
  notes: readonly ThreadNote[],
  viewerId: string,
  permissions: HomePermissions,
  now: number,
): Array<{ item: NeedsYouItem; at: string }> {
  if (!permissions.edit && !permissions.approve) return [];
  const since = now - THREAD_TODO_DAYS * DAY;
  const byCampaign = new Map<string, ThreadNote[]>();
  for (const note of notes) byCampaign.set(note.campaign_id, [...(byCampaign.get(note.campaign_id) ?? []), note]);

  const out: Array<{ item: NeedsYouItem; at: string }> = [];
  for (const [campaignId, list] of byCampaign) {
    const newestFirst = [...list].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    const myLast = newestFirst.find((n) => n.author_id === viewerId);
    const answeredAt = myLast ? Date.parse(myLast.at) : -Infinity;

    const mention = newestFirst.find(
      (n) => n.mentions.includes(viewerId) && n.author_id !== viewerId && Date.parse(n.at) > answeredAt && Date.parse(n.at) >= since,
    );
    if (mention) {
      out.push({
        at: mention.at,
        item: {
          key: `mention:${campaignId}`,
          kind: "message",
          title: `${mention.author} mentioned you`,
          detail: `${mention.campaign_name} · “${preview(mention.text)}”`,
          href: `/campaigns/${campaignId}#thread`,
          cta: "Reply",
          due_date: null,
        },
      });
    }

    const latest = newestFirst[0];
    if (permissions.edit && latest && latest.from === "creator" && Date.parse(latest.at) >= since) {
      out.push({
        at: latest.at,
        item: {
          key: `creator:${campaignId}`,
          kind: "message",
          title: `${latest.author} is waiting for a reply`,
          detail: `${latest.campaign_name} · “${preview(latest.text)}”`,
          href: `/campaigns/${campaignId}#thread`,
          cta: "Reply",
          due_date: null,
        },
      });
    }
  }
  return out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

// ── The agents' latest moves ────────────────────────────────────────────────

export interface AgentMove {
  id: string;
  campaign_id: string;
  campaign_name: string;
  actor: string;
  message: string;
  at: string;
}

/**
 * The same move made again and again (the matching agent's daily "no creators fit yet") shows once, with how
 * many times, at its latest. Newest first in, newest first out.
 */
export function collapseMoves(moves: readonly AgentMove[]): Array<AgentMove & { times: number }> {
  const out: Array<AgentMove & { times: number }> = [];
  for (const move of moves) {
    const same = out.find((m) => m.campaign_id === move.campaign_id && m.actor === move.actor && m.message === move.message);
    if (same) same.times += 1;
    else out.push({ ...move, times: 1 });
  }
  return out;
}

// ── The headline ────────────────────────────────────────────────────────────

export function greeting(hour: number): string {
  if (hour < 5) return "Good evening";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

/** "3 campaigns running. 2 things on your to-do list." */
export function headline(running: number, needs: number, permissions: HomePermissions): string {
  const campaigns = running === 0 ? "No campaigns running yet." : `${running} ${running === 1 ? "campaign" : "campaigns"} running.`;
  if (!permissions.edit && !permissions.approve) return campaigns;
  const waiting = needs === 0 ? "Your to-do list is clear." : `${needs} ${needs === 1 ? "thing" : "things"} on your to-do list.`;
  return `${campaigns} ${waiting}`;
}

/** The line under the headline: what the agents did this week, or what they will do. */
export function agentsLine(movesThisWeek: number, running: number): string {
  if (movesThisWeek > 0) {
    return `Your agents made ${movesThisWeek} ${movesThisWeek === 1 ? "move" : "moves"} this week: writing briefs, shortlisting creators, agreeing prices, checking pieces and scheduling posts.`;
  }
  return running > 0
    ? "Your agents pick up each campaign at its next step and put anything only you can do on your to-do list."
    : "Start a campaign and the agents write the brief, find the best creators, agree prices with the creators' own agents, check every piece and schedule the posts.";
}

// ── A starter campaign ──────────────────────────────────────────────────────

/**
 * "Start a starter campaign" (Charles 2026-11-30: "How could I easily set up a pilot or demo?"): a small first
 * campaign with real creators, three short videos due in three weeks, with the agents finding creators and
 * agreeing prices. The person still approves the brief, the creator and the final cut, and can change anything.
 * Called a starter campaign since 12-05, so it isn't mistaken for the paid one-month pilot (pilotRules.ts).
 */
export const STARTER = {
  name: "Starter campaign",
  quantities: { tiktok_video: 1, instagram_reel: 1, youtube_short: 1 } as Record<string, number>,
  dueInDays: 21,
};

/** The starter campaign's due date, as the form's date field wants it. */
export function starterDueDate(now: number): string {
  return new Date(now + STARTER.dueInDays * 86_400_000).toISOString().slice(0, 10);
}
