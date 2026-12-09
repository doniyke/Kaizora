// Campaign history (Charles 2026-12-04: "Will there be campaign history. This will help ensure repeatability.
// Campaign history needs to be detailed and easy to access. May possibly reuse elements of past campaigns.").
// What a finished campaign's record shows, and the parts "Run it again" can reuse. Pure: the node:test suite
// loads this file directly.

/** Campaigns that are over: the History tab. */
export const HISTORY_STATUSES = ["delivered", "completed", "cancelled"] as const;

export function isHistory(status: string): boolean {
  return (HISTORY_STATUSES as readonly string[]).includes(status);
}

// ── Results ────────────────────────────────────────────────────────────────

export interface PostNumbers {
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
}

export interface Results {
  /** Posts that went out. */
  posted: number;
  /** Totals over the posts that reported each number; null when none did. */
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
}

const NUMBER_KEYS = ["views", "likes", "comments", "shares", "saves"] as const;

/** What the campaign's posts did, added up. A number no post reported stays null, never 0. */
export function sumResults(posts: ReadonlyArray<{ status: string; metrics?: Partial<PostNumbers> | null }>): Results {
  const out: Results = { posted: 0, views: null, likes: null, comments: null, shares: null, saves: null };
  for (const post of posts) {
    if (post.status === "posted") out.posted += 1;
    for (const key of NUMBER_KEYS) {
      const n = post.metrics?.[key];
      if (typeof n === "number" && Number.isFinite(n) && n >= 0) out[key] = (out[key] ?? 0) + n;
    }
  }
  return out;
}

// ── Timeline ───────────────────────────────────────────────────────────────

export interface Dates {
  created_at: string;
  brief_approved_at?: string | null;
  hired_at?: string | null;
  delivered_at?: string | null;
  completed_at?: string | null;
  cancelled_at?: string | null;
}

export type ProductionKind = "creator" | "agent" | "team";

export interface Milestone {
  key: string;
  label: string;
  at: string;
}

/** The dates that happened, in order. "Hired" reads as who started making it. */
export function timeline(dates: Dates, production: ProductionKind = "creator"): Milestone[] {
  const started = production === "agent" ? "Agent started" : production === "team" ? "Handed to the team" : "Creator hired";
  const rows: Array<[string, string, string | null | undefined]> = [
    ["created", "Created", dates.created_at],
    ["brief", "Brief approved", dates.brief_approved_at],
    ["hired", started, dates.hired_at],
    ["delivered", "Delivered", dates.delivered_at],
    ["completed", "Posted and closed", dates.completed_at],
    ["cancelled", "Cancelled", dates.cancelled_at],
  ];
  return rows
    .filter((row): row is [string, string, string] => typeof row[2] === "string" && Number.isFinite(Date.parse(row[2])))
    .map(([key, label, at]) => ({ key, label, at }))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** Days between two moments, to one decimal; null when either is missing. */
export function daysBetween(from: string | null | undefined, to: string | null | undefined): number | null {
  if (!from || !to) return null;
  const ms = Date.parse(to) - Date.parse(from);
  if (!Number.isFinite(ms) || ms < 0) return null;
  return Math.round((ms / 86_400_000) * 10) / 10;
}

// ── Pieces and people ──────────────────────────────────────────────────────

export interface PieceStats {
  total: number;
  approved: number;
  /** Every version sent, across pieces. */
  versions: number;
  /** Rounds of changes the brand asked for. */
  rounds: number;
  /** Versions the check agent sent back before anyone had to look. */
  caught: number;
  /** Approved on the first version sent. */
  first_time: number;
}

export function pieceStats(
  deliverables: ReadonlyArray<{ status: string; revision_count: number; versions: ReadonlyArray<{ review: string | null }> }>,
): PieceStats {
  const stats: PieceStats = { total: deliverables.length, approved: 0, versions: 0, rounds: 0, caught: 0, first_time: 0 };
  for (const d of deliverables) {
    if (d.status === "approved") stats.approved += 1;
    stats.versions += d.versions.length;
    stats.rounds += d.revision_count;
    stats.caught += d.versions.filter((v) => v.review === "agent_changes_requested").length;
    if (d.status === "approved" && d.versions.length === 1) stats.first_time += 1;
  }
  return stats;
}

/** Who made it, in a few words. */
export function madeBy(production: ProductionKind, creatorName: string | null, makerName: string | null): string {
  if (production === "agent") return "Your Remix Studio agent";
  if (production === "team") return makerName ? `${makerName}, in-house` : "Your team, in-house";
  return creatorName ?? "No creator hired";
}

/** The people on the brand's side who wrote in the thread or took a step, each once, most active first. */
export function teamInvolved(events: ReadonlyArray<{ actor: string; actor_label: string | null }>): string[] {
  const counts = new Map<string, number>();
  for (const e of events) {
    const name = e.actor === "brand" ? e.actor_label?.trim() : null;
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
}

// ── Run it again ───────────────────────────────────────────────────────────

/** What "Run it again" can bring over, in the order the form shows them. */
export const REUSE_PARTS = {
  brief: { label: "The approved brief", hint: "Copied and fitted to the new deliverables; it starts at your review, with no redraft." },
  deliverables: { label: "The deliverables", hint: "The same formats and quantities." },
  budget: { label: "Budget, rights and rounds of changes", hint: "What you paid for, and on what terms." },
  creator: { label: "The same creator", hint: "Invited: their agent prices it first." },
  posting: { label: "The posting schedule", hint: "The same time of day, time zone and spacing." },
  settings: { label: "Autopilot and who to shortlist from", hint: "As this campaign ran." },
} as const;
export type ReusePart = keyof typeof REUSE_PARTS;
export const REUSE_KEYS = Object.keys(REUSE_PARTS) as ReusePart[];

export function isReusePart(value: unknown): value is ReusePart {
  return typeof value === "string" && Object.hasOwn(REUSE_PARTS, value);
}

/** The parts a past campaign can give: the brief only once approved, the creator only if one made it. */
export function reusableParts(past: { brief_approved_at?: string | null; has_brief: boolean; creator_id?: string | null; production: ProductionKind }): ReusePart[] {
  return REUSE_KEYS.filter((part) => {
    if (part === "brief") return past.has_brief && Boolean(past.brief_approved_at);
    if (part === "creator") return past.production === "creator" && Boolean(past.creator_id);
    return true;
  });
}

/** The new campaign's name: "Summer launch" → "Summer launch (2)" → "Summer launch (3)". */
export function againName(name: string): string {
  const match = /^(.*) \((\d{1,3})\)$/.exec(name.trim());
  const next = match ? `${match[1]} (${Number(match[2]) + 1})` : `${name.trim()} (2)`;
  return next.slice(0, 120);
}

/** The feed lines that tie the two campaigns together. */
export function reuseMessages(pastName: string, nextName: string, parts: readonly ReusePart[]): { past: string; next: string } {
  const what = parts.map((part) => REUSE_PARTS[part].label.replace(/^The /, "the ")).join(", ");
  return {
    past: `Ran again as ${nextName}.`,
    next: `Started from ${pastName}${what ? `, reusing ${what}` : ""}.`,
  };
}
