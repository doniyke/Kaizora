// A campaign's thread: one place where the brand's team, the creator, the client and the agents
// coordinate (Charles 2026-12-04: "how do team members communicate with each other", "There has to
// utmost coordination between all parties"). Pure: who may post, @mentions, and how the pieces
// (messages, agent moves, client comments, approval steps) read as one thread.

export const MESSAGE_MAX = 2000;

/** Who a brand-side message is for: the team only, or the team and the hired creator. */
export type ThreadAudience = "team" | "creator";

/** campaign_events.visible_to for each audience. */
export const AUDIENCE_VISIBILITY: Record<ThreadAudience, "brand" | "both"> = { team: "brand", creator: "both" };

export interface Teammate {
  id: string;
  name: string;
  /** "Owner", "Producer", … */
  role: string;
}

/** Everyone in the workspace may post except viewers, who only read. */
export function canPost(role: string): boolean {
  return role === "owner" || role === "admin" || role === "producer" || role === "reviewer";
}

export function cleanMessage(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return text ? text.slice(0, MESSAGE_MAX) : null;
}

/**
 * The teammates named with @ in a message ("@Ada Lovelace can you check the hook?"). Longest names
 * first, so "@Ada Lovelace" isn't read as "@Ada"; each person once; case doesn't matter.
 */
export function findMentions(text: string, teammates: Teammate[]): string[] {
  const lower = text.toLowerCase();
  const found = new Set<string>();
  const byLength = [...teammates].filter((t) => t.name.trim()).sort((a, b) => b.name.length - a.name.length);
  const taken: Array<[number, number]> = [];
  for (const mate of byLength) {
    const needle = `@${mate.name.toLowerCase()}`;
    let from = 0;
    while (true) {
      const at = lower.indexOf(needle, from);
      if (at < 0) break;
      const end = at + needle.length;
      const next = lower[end];
      const boundary = next === undefined || !/[\p{L}\p{N}_]/u.test(next);
      const overlaps = taken.some(([s, e]) => at < e && end > s);
      if (boundary && !overlaps) {
        found.add(mate.id);
        taken.push([at, end]);
      }
      from = end;
    }
  }
  return [...found];
}

/** The @word being typed at the cursor, for the mention picker: "@ad" → "ad"; null when not in one. */
export function mentionQuery(text: string, cursor: number): { query: string; start: number } | null {
  const before = text.slice(0, cursor);
  const match = /(^|\s)@([\p{L}\p{N}_.' -]{0,30})$/u.exec(before);
  if (!match) return null;
  // A space ends the query unless what's typed still starts a teammate's full name; the picker filters.
  return { query: match[2], start: before.length - match[2].length - 1 };
}

/** Teammates whose name starts with (or has a word starting with) the query. */
export function mentionMatches(query: string, teammates: Teammate[], exceptId?: string, limit = 6): Teammate[] {
  const q = query.trim().toLowerCase();
  return teammates
    .filter((t) => t.id !== exceptId)
    .filter((t) => !q || t.name.toLowerCase().startsWith(q) || t.name.toLowerCase().split(/\s+/).some((word) => word.startsWith(q)))
    .slice(0, limit);
}

/** Put the picked teammate's name in place of the @query being typed. */
export function insertMention(text: string, start: number, cursor: number, name: string): { text: string; cursor: number } {
  const inserted = `@${name} `;
  return { text: text.slice(0, start) + inserted + text.slice(cursor), cursor: start + inserted.length };
}

// ── One thread from several sources ─────────────────────────────────────────

export type EntryKind = "message" | "move" | "client" | "approval";
export type EntryFrom = "team" | "creator" | "client" | "agent" | "system";

export interface ThreadEntry {
  id: string;
  at: string;
  kind: EntryKind;
  from: EntryFrom;
  /** "Ada Lovelace", "Brief agent", "Maya Torres (client)" … */
  name: string;
  /** "Producer", "Creator", "Client" … */
  role: string | null;
  text: string;
  /** Messages only: who it was for. */
  audience: ThreadAudience | null;
  /** The person reading wrote it. */
  mine: boolean;
  /** The person reading was @mentioned in it. */
  mentions_you: boolean;
  /** For a client or approval entry: "Approved", "Asked for changes", "Commented". */
  badge: string | null;
}

export interface EventRow {
  id: number | string;
  actor: string;
  actor_label: string | null;
  kind: string;
  message: string;
  visible_to?: string | null;
  data?: Record<string, unknown> | null;
  created_at: string;
}

const str = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
const ids = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);

/** A campaign_events row as a thread entry, read by `viewerId` (a teammate or the creator). */
export function eventEntry(row: EventRow, viewerId: string, viewer: "brand" | "creator"): ThreadEntry {
  const data = row.data ?? {};
  const isMessage = row.kind === "message";
  const from: EntryFrom =
    row.actor === "brand" ? "team" : row.actor === "creator" ? "creator" : row.actor === "agent" ? "agent" : "system";
  const authorId = str(data.author_id);
  const fallbackName = from === "team" ? (viewer === "creator" ? "The brand" : "Your team") : from === "creator" ? "Creator" : from === "agent" ? "Agent" : "KAIZORA";
  return {
    id: `e${row.id}`,
    at: row.created_at,
    kind: isMessage ? "message" : "move",
    from,
    name: row.actor_label || fallbackName,
    role: isMessage ? (from === "creator" ? "Creator" : viewer === "creator" ? "Brand team" : str(data.role_label)) : null,
    text: row.message,
    audience: isMessage && from === "team" ? (row.visible_to === "brand" ? "team" : "creator") : isMessage && from === "creator" ? "creator" : null,
    // Only the hired creator writes as the creator, so on their side every creator message is theirs.
    mine: isMessage && (viewer === "creator" ? from === "creator" : authorId !== null && authorId === viewerId),
    mentions_you: isMessage && ids(data.mentions).includes(viewerId),
    badge: null,
  };
}

const CLIENT_BADGE: Record<string, string> = { comment: "Commented", approved: "Approved", changes_requested: "Asked for changes" };

export interface FeedbackRow {
  id: string;
  kind: string;
  name: string;
  body: string | null;
  file_title?: string | null;
  created_at: string;
}

/** A client's comment or decision on the campaign's review link. */
export function clientEntry(row: FeedbackRow): ThreadEntry {
  const about = row.file_title ? `On "${row.file_title}": ` : "";
  return {
    id: `c${row.id}`,
    at: row.created_at,
    kind: "client",
    from: "client",
    name: row.name,
    role: "Client",
    text: row.body ? `${about}${row.body}` : row.kind === "approved" ? "Approved the set." : `${about}No note.`,
    audience: null,
    mine: false,
    mentions_you: false,
    badge: CLIENT_BADGE[row.kind] ?? null,
  };
}

const APPROVAL_BADGE: Record<string, string> = {
  submitted: "Sent for approval",
  approved: "Approved",
  changes_requested: "Asked for changes",
  comment: "Commented",
  resubmitted: "Sent again",
  cancelled: "Withdrew",
};

export interface ApprovalEventRow {
  id: number | string;
  decision: string;
  actor_id: string | null;
  actor_label: string;
  note: string | null;
  step_name: string | null;
  title: string;
  created_at: string;
}

/** A step in one of the campaign's approvals: who decided what, at which step. */
export function approvalEntry(row: ApprovalEventRow, viewerId: string): ThreadEntry {
  const badge = APPROVAL_BADGE[row.decision] ?? null;
  const where = row.step_name ? ` (${row.step_name})` : "";
  return {
    id: `a${row.id}`,
    at: row.created_at,
    kind: "approval",
    from: "team",
    name: row.actor_label,
    role: null,
    text: row.note ? `${row.title}${where}: ${row.note}` : `${row.title}${where}`,
    audience: null,
    mine: row.actor_id !== null && row.actor_id === viewerId,
    mentions_you: false,
    badge,
  };
}

/** Oldest first, the newest `limit` kept, so the thread reads top to bottom like a chat. */
export function mergeThread(entries: ThreadEntry[], limit = 200): ThreadEntry[] {
  return [...entries].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id)).slice(-limit);
}

/** What a mention notification says. */
export function mentionNotice(author: string, campaign: string, text: string): { title: string; body: string } {
  const preview = text.length > 140 ? `${text.slice(0, 137)}…` : text;
  return { title: `${author} mentioned you on ${campaign}`, body: preview };
}

/** What the creator's notification says when the team writes to them, and the team's when the creator writes. */
export function messageNotice(author: string, campaign: string, text: string): { title: string; body: string } {
  const preview = text.length > 140 ? `${text.slice(0, 137)}…` : text;
  return { title: `New message from ${author} on ${campaign}`, body: preview };
}

/** A name to show for a person: their display name, else the part of their email before the @. */
export function personName(displayName: string | null | undefined, email: string | null | undefined): string {
  const name = (displayName ?? "").trim();
  if (name) return name.slice(0, 60);
  const local = (email ?? "").split("@")[0]?.trim();
  return local ? local.slice(0, 60) : "Teammate";
}
