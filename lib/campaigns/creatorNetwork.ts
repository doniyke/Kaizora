// A brand's or agency's own creators: the creator directory, "My creators",
// and the creators whose work it approved (directoryRules.ts holds the rules).
// Server only — this uses the service role.

import { supabaseAdmin } from "@/lib/supabaseServer";
import { loadCreatorProfile, peopleById, type CreatorProfileRow } from "@/lib/campaigns/data";
import { CampaignActionError } from "@/lib/campaigns/hiring";
import type { PastWork } from "@/lib/campaigns/matching";
import { loadTrust, type Trust } from "@/lib/campaigns/trust";
import { creatorCards, type CreatorCard } from "@/lib/campaigns/views";
import {
  DIRECTORY_PAGE,
  matchesDirectory,
  sortDirectory,
  TEAM_MAX,
  TEAM_NOTE_MAX,
  type DirectoryEntry,
  type DirectoryFilters,
} from "@/lib/campaigns/directoryRules";

export { loadTrust, type Trust };

export async function addToTeam(ownerId: string, creatorId: string, note: string | null): Promise<void> {
  if (creatorId === ownerId) throw new CampaignActionError("You can't add yourself.");
  const profile = await loadCreatorProfile(creatorId);
  if (!profile) throw new CampaignActionError("This creator doesn't have a campaign profile.", 404);
  const { count } = await supabaseAdmin
    .from("campaign_team_members")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", ownerId);
  const { data: already } = await supabaseAdmin
    .from("campaign_team_members")
    .select("id")
    .eq("owner_id", ownerId)
    .eq("creator_id", creatorId)
    .maybeSingle();
  if (!already && (count ?? 0) >= TEAM_MAX) {
    throw new CampaignActionError(`You can keep up to ${TEAM_MAX} creators. Remove one first.`);
  }
  const { error } = await supabaseAdmin
    .from("campaign_team_members")
    .upsert(
      { owner_id: ownerId, creator_id: creatorId, note: note ? note.slice(0, TEAM_NOTE_MAX) : null },
      { onConflict: "owner_id,creator_id" },
    );
  if (error) throw new Error(`Could not add the creator: ${error.message}`);
}

export async function removeFromTeam(ownerId: string, creatorId: string): Promise<void> {
  const { error } = await supabaseAdmin
    .from("campaign_team_members")
    .delete()
    .eq("owner_id", ownerId)
    .eq("creator_id", creatorId);
  if (error) throw new Error(`Could not remove the creator: ${error.message}`);
}

export interface NetworkCard extends CreatorCard {
  open_to_briefs: boolean;
  on_team: boolean;
  team_note: string | null;
  worked_with_you: PastWork | null;
}

function withTrust(card: CreatorCard, trust: Trust, open: boolean): NetworkCard {
  const member = trust.team.get(card.id);
  return {
    ...card,
    open_to_briefs: open,
    on_team: Boolean(member),
    team_note: member?.note ?? null,
    worked_with_you: trust.workedWith.get(card.id) ?? null,
  };
}

/** Ids of creators whose name contains the search. */
async function nameMatches(q: string): Promise<Set<string>> {
  const pattern = `%${q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
  const { data } = await supabaseAdmin.from("profiles").select("id").ilike("display_name", pattern).limit(1000);
  return new Set((data ?? []).map((row) => row.id as string));
}

function entryOf(row: CreatorProfileRow): DirectoryEntry {
  return {
    user_id: row.user_id,
    headline: row.headline ?? null,
    niches: row.niches ?? [],
    platforms: row.platforms ?? [],
    rates: row.rates ?? {},
    minimum_cents: row.minimum_cents ?? 0,
    flexibility_percent: row.flexibility_percent ?? 0,
    turnaround_days: row.turnaround_days ?? 7,
    agent_can_accept: row.agent_can_accept ?? false,
    completed_campaigns: row.completed_campaigns ?? 0,
    on_time_campaigns: row.on_time_campaigns ?? 0,
    deliverables_delivered: row.deliverables_delivered ?? 0,
    deliverables_first_pass: row.deliverables_first_pass ?? 0,
    rating_count: row.rating_count ?? 0,
    rating_average: row.rating_average == null ? null : Number(row.rating_average),
    hire_again_count: row.hire_again_count ?? 0,
  };
}

/** The directory: every creator open to briefs that fits the filters, a page at a time. */
export async function directoryView(viewerId: string, filters: DirectoryFilters, offset: number) {
  const [{ data, error }, trust, names] = await Promise.all([
    supabaseAdmin
      .from("creator_campaign_profiles")
      .select("*")
      .eq("open_to_briefs", true)
      .neq("user_id", viewerId)
      .limit(5000),
    loadTrust(viewerId),
    filters.q ? nameMatches(filters.q) : Promise.resolve(new Set<string>()),
  ]);
  if (error) throw new Error(`Could not load creators: ${error.message}`);
  const trusted = (id: string) => trust.team.has(id) || trust.workedWith.has(id);
  const found = sortDirectory(
    ((data ?? []) as CreatorProfileRow[]).map(entryOf).filter((entry) => matchesDirectory(entry, filters, names)),
    filters.sort,
    trusted,
  );
  const start = Math.max(0, Math.floor(offset) || 0);
  const page = found.slice(start, start + DIRECTORY_PAGE);
  const cards = await creatorCards(page.map((entry) => entry.user_id));
  return {
    creators: page.map((entry) => cards.get(entry.user_id)).filter((card): card is CreatorCard => Boolean(card)).map((card) => withTrust(card, trust, true)),
    total: found.length,
    next_offset: start + DIRECTORY_PAGE < found.length ? start + DIRECTORY_PAGE : null,
    team_count: trust.team.size,
  };
}

/** "My creators": everyone on the team, open to briefs or not, with the brand's notes. */
export async function teamView(viewerId: string) {
  const trust = await loadTrust(viewerId);
  const ids = Array.from(trust.team.keys());
  const [cards, { data: open }] = await Promise.all([
    creatorCards(ids),
    ids.length
      ? supabaseAdmin.from("creator_campaign_profiles").select("user_id, open_to_briefs").in("user_id", ids)
      : Promise.resolve({ data: [] as Array<{ user_id: string; open_to_briefs: boolean }> }),
  ]);
  const openBy = new Map((open ?? []).map((row) => [row.user_id as string, row.open_to_briefs === true]));
  return {
    creators: ids
      .map((id) => cards.get(id))
      .filter((card): card is CreatorCard => Boolean(card))
      .map((card) => withTrust(card, trust, openBy.get(card.id) ?? false)),
    total: ids.length,
    next_offset: null,
    team_count: ids.length,
  };
}

/** What the signed-in account has to do with a creator, for their profile page. */
export async function viewerTrust(viewerId: string, creatorId: string) {
  if (viewerId === creatorId) return { is_self: true, on_team: false, team_note: null, worked_with_you: null };
  const trust = await loadTrust(viewerId);
  const member = trust.team.get(creatorId);
  return {
    is_self: false,
    on_team: Boolean(member),
    team_note: member?.note ?? null,
    worked_with_you: trust.workedWith.get(creatorId) ?? null,
  };
}

/** Names for invited creators, in order. */
export async function namesOf(ids: string[]): Promise<Array<{ id: string; name: string }>> {
  const people = await peopleById(ids);
  return ids.map((id) => ({ id, name: people.get(id)?.display_name ?? "KAIZORA creator" }));
}
