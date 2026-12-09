// The Enterprise home's data in one go (app/api/agency/home): campaign progress and milestones, this person's
// to-do list (by their role, with the thread messages waiting on them), the latest thread messages, the agents'
// latest negotiations with creators' agents, and their latest moves.

import { CAMPAIGN_STATUS, QUOTE_STATUS, type QuoteStatus } from "@/lib/campaigns/catalog";
import { listOwnedCampaigns, type TranscriptEntry } from "@/lib/campaigns/data";
import { productionOf } from "@/lib/campaigns/remixRules";
import { creatorCards } from "@/lib/campaigns/views";
import { listApprovals } from "@/lib/enterprise/approvals";
import {
  CLOSED_STATUSES,
  collapseMoves,
  homePermissions,
  milestones,
  needsYou,
  nextMove,
  type ApprovalWaiting,
  type HomeCampaign,
  type ThreadNote,
} from "@/lib/enterprise/homeRules";
import type { WorkspaceActor } from "@/lib/enterprise/workspace";
import { supabaseAdmin } from "@/lib/supabaseServer";

/** How many of each the home shows; the full lists are a click away. */
const RUNNING_SHOWN = 12;
const CONVERSATIONS_SHOWN = 4;
const MOVES_SHOWN = 6;
const MESSAGES_SHOWN = 6;

export async function homeView(actor: WorkspaceActor) {
  const owner = actor.ownerId;
  const permissions = homePermissions(actor.role);
  const campaigns = await listOwnedCampaigns(owner);
  const ids = campaigns.map((c) => c.id);
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const none = <T,>() => Promise.resolve({ data: [] as T[], count: 0 });

  const [brands, deliverables, quotes, moves, movesThisWeek, approvals, messages] = await Promise.all([
    supabaseAdmin.from("campaign_brands").select("id, name").eq("owner_id", owner),
    ids.length
      ? supabaseAdmin.from("campaign_deliverables").select("campaign_id, status").in("campaign_id", ids)
      : none<{ campaign_id: string; status: string }>(),
    ids.length
      ? supabaseAdmin
          .from("campaign_quotes")
          .select("id, campaign_id, creator_id, status, match_score, match_reasons, total_cents, price_breakdown, transcript, updated_at")
          .in("campaign_id", ids)
          .order("updated_at", { ascending: false })
          .limit(30)
      : none<QuoteRowLite>(),
    ids.length
      ? supabaseAdmin
          .from("campaign_events")
          .select("id, campaign_id, actor_label, kind, message, created_at")
          .in("campaign_id", ids)
          .eq("actor", "agent")
          .in("visible_to", ["brand", "both"])
          .order("created_at", { ascending: false })
          .limit(MOVES_SHOWN * 4)
      : none<EventLite>(),
    ids.length
      ? supabaseAdmin
          .from("campaign_events")
          .select("id", { count: "exact", head: true })
          .in("campaign_id", ids)
          .eq("actor", "agent")
          .in("visible_to", ["brand", "both"])
          .gte("created_at", weekAgo)
      : none<never>(),
    permissions.approve ? listApprovals(actor, { status: "in_review" }) : Promise.resolve([]),
    // The threads' messages from the last week (more than shown: the to-do list reads them all).
    ids.length
      ? supabaseAdmin
          .from("campaign_events")
          .select("id, campaign_id, actor, actor_label, message, visible_to, data, created_at")
          .in("campaign_id", ids)
          .eq("kind", "message")
          .in("visible_to", ["brand", "both"])
          .gte("created_at", weekAgo)
          .order("created_at", { ascending: false })
          .limit(200)
      : none<MessageLite>(),
  ]);

  const brandName = new Map(((brands.data ?? []) as Array<{ id: string; name: string }>).map((b) => [b.id, b.name]));
  const pieces = new Map<string, HomeCampaign["pieces"]>();
  for (const row of (deliverables.data ?? []) as Array<{ campaign_id: string; status: string }>) {
    const entry = pieces.get(row.campaign_id) ?? { total: 0, approved: 0, review: 0 };
    entry.total += 1;
    if (row.status === "approved") entry.approved += 1;
    if (row.status === "in_review") entry.review += 1;
    pieces.set(row.campaign_id, entry);
  }
  const home: HomeCampaign[] = campaigns.map((c) => ({
    id: c.id,
    name: c.name,
    brand: c.brand_id ? brandName.get(c.brand_id) ?? null : null,
    status: c.status,
    status_detail: c.status_detail,
    production: productionOf(c),
    due_date: c.due_date,
    pieces: pieces.get(c.id) ?? { total: 0, approved: 0, review: 0 },
    created_at: c.created_at,
  }));
  const campaignName = new Map(home.map((c) => [c.id, c.name]));
  const notes: ThreadNote[] = ((messages.data ?? []) as MessageLite[]).map((m) => ({
    id: String(m.id),
    campaign_id: m.campaign_id,
    campaign_name: campaignName.get(m.campaign_id) ?? "Campaign",
    from: m.actor === "creator" ? "creator" : "team",
    author_id: typeof m.data?.author_id === "string" ? m.data.author_id : null,
    author: m.actor_label ?? (m.actor === "creator" ? "The creator" : "Your team"),
    text: m.message,
    mentions: Array.isArray(m.data?.mentions) ? (m.data.mentions as unknown[]).filter((x): x is string => typeof x === "string") : [],
    team_only: m.visible_to === "brand",
    at: m.created_at,
  }));
  const running = home.filter((c) => !CLOSED_STATUSES.has(c.status));
  // Soonest due first; undated after, newest first.
  running.sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999") || b.created_at.localeCompare(a.created_at));

  const waiting: ApprovalWaiting[] = (approvals as Awaited<ReturnType<typeof listApprovals>>)
    .filter((a) => a.waiting_for_me)
    .map((a) => ({
      id: a.id,
      title: a.title,
      client_name: a.client_name,
      campaign_name: a.campaign_name,
      step_name: a.step?.name ?? null,
      files: a.files,
      updated_at: a.updated_at,
    }));

  // The agents' conversations: the latest quotes where the brand's agent and a creator's agent talked.
  const talked = ((quotes.data ?? []) as QuoteRowLite[])
    .filter((q) => Array.isArray(q.transcript) && q.transcript.length > 0)
    .slice(0, CONVERSATIONS_SHOWN);
  const cards = talked.length ? await creatorCards(talked.map((q) => q.creator_id)) : new Map();

  const totals = running.reduce(
    (sum, c) => ({ approved: sum.approved + c.pieces.approved, total: sum.total + c.pieces.total }),
    { approved: 0, total: 0 },
  );

  return {
    role: actor.role,
    permissions,
    counts: {
      running: running.length,
      finished: home.filter((c) => c.status === "completed").length,
      pieces_approved: totals.approved,
      pieces_total: totals.total,
      agent_moves_this_week: movesThisWeek.count ?? 0,
    },
    campaigns: running.slice(0, RUNNING_SHOWN).map((c) => ({
      ...c,
      status_label: CAMPAIGN_STATUS[c.status].label,
      milestones: milestones(c.status, c.production),
      next: nextMove(c),
    })),
    needs_you: needsYou(home, waiting, permissions, Date.now(), { notes, viewerId: actor.userId }),
    messages: notes.slice(0, MESSAGES_SHOWN).map((n) => ({ ...n, mine: n.author_id === actor.userId, mentions_you: n.mentions.includes(actor.userId) })),
    conversations: talked.map((q) => {
      const card = cards.get(q.creator_id);
      const status = q.status as QuoteStatus;
      return {
        id: q.id,
        campaign_id: q.campaign_id,
        campaign_name: campaignName.get(q.campaign_id) ?? "Campaign",
        creator: { name: card?.display_name ?? "KAIZORA creator", avatar_url: card?.avatar_url ?? null, level: card?.level_label ?? null },
        status,
        status_label: QUOTE_STATUS[status]?.brand ?? q.status,
        match_score: q.match_score,
        reasons: (q.match_reasons ?? []).slice(0, 3),
        total_cents: q.total_cents,
        counter_cents: status === "over_budget" ? (q.price_breakdown as { counter_cents?: number | null })?.counter_cents ?? null : null,
        messages: q.transcript.map((m) => ({ from: m.from, text: m.text, amount_cents: m.amount_cents ?? null, at: m.at })),
      };
    }),
    moves: collapseMoves(((moves.data ?? []) as EventLite[]).map((e) => ({
      id: e.id,
      campaign_id: e.campaign_id,
      campaign_name: campaignName.get(e.campaign_id) ?? "Campaign",
      actor: e.actor_label ?? "Agent",
      message: e.message,
      at: e.created_at,
    }))).slice(0, MOVES_SHOWN),
  };
}

interface QuoteRowLite {
  id: string;
  campaign_id: string;
  creator_id: string;
  status: string;
  match_score: number;
  match_reasons: string[] | null;
  total_cents: number | null;
  price_breakdown: Record<string, unknown> | null;
  transcript: TranscriptEntry[];
  updated_at: string;
}

interface MessageLite {
  id: string | number;
  campaign_id: string;
  actor: string;
  actor_label: string | null;
  message: string;
  visible_to: string;
  data: { author_id?: unknown; mentions?: unknown } | null;
  created_at: string;
}

interface EventLite {
  id: string;
  campaign_id: string;
  actor_label: string | null;
  kind: string;
  message: string;
  created_at: string;
}
