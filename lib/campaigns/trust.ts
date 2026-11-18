// The creators a brand or agency trusts: its own team ("My creators") and the
// creators whose delivered work it approved and was happy with. The matching
// agent puts them first; the directory shows them first. Server only.

import { supabaseAdmin } from "@/lib/supabaseServer";
import type { PastWork } from "@/lib/campaigns/matching";
import { TEAM_MAX, workedWithFrom } from "@/lib/campaigns/directoryRules";

export interface TeamMember {
  creator_id: string;
  note: string | null;
  added_at: string;
}

export interface Trust {
  team: Map<string, TeamMember>;
  workedWith: Map<string, PastWork>;
}

/** "My creators", newest first. Empty before 20261125 is run, so matching still works. */
export async function listTeam(ownerId: string): Promise<TeamMember[]> {
  const { data, error } = await supabaseAdmin
    .from("campaign_team_members")
    .select("creator_id, note, created_at")
    .eq("owner_id", ownerId)
    .order("created_at", { ascending: false })
    .limit(TEAM_MAX);
  if (error) {
    console.warn("[campaigns/team] could not read the team", error.message);
    return [];
  }
  return (data ?? []).map((row) => ({ creator_id: row.creator_id as string, note: (row.note as string | null) ?? null, added_at: row.created_at as string }));
}

/** Creators whose delivered work this account approved and was happy with. */
export async function loadWorkedWith(ownerId: string): Promise<Map<string, PastWork>> {
  const { data: done } = await supabaseAdmin
    .from("campaigns")
    .select("id, name, creator_id, delivered_at, completed_at")
    .eq("owner_id", ownerId)
    .in("status", ["delivered", "completed"])
    .not("creator_id", "is", null)
    .limit(500);
  const rows = done ?? [];
  if (rows.length === 0) return new Map();
  const { data: reviews } = await supabaseAdmin
    .from("campaign_reviews")
    .select("campaign_id, overall, would_hire_again")
    .in("campaign_id", rows.map((row) => row.id as string));
  const reviewBy = new Map((reviews ?? []).map((row) => [row.campaign_id as string, row]));
  return workedWithFrom(
    rows.map((row) => {
      const review = reviewBy.get(row.id as string);
      return {
        creator_id: row.creator_id as string,
        campaign_name: row.name as string,
        finished_at: (row.completed_at as string | null) ?? (row.delivered_at as string | null),
        review: review ? { overall: Number(review.overall), would_hire_again: review.would_hire_again === true } : null,
      };
    }),
  );
}

export async function loadTrust(ownerId: string): Promise<Trust> {
  const [team, workedWith] = await Promise.all([listTeam(ownerId), loadWorkedWith(ownerId)]);
  return { team: new Map(team.map((member) => [member.creator_id, member])), workedWith };
}

