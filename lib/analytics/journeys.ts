// The User journeys report (superadmin): reads the period's page views and actions, works out who each
// session belongs to (a visitor, a creator, or a business with an agency or Enterprise workspace) and hands the rows to
// journeyReport (lib/analytics/journeyRules.ts), which does the counting.

import { supabaseAdmin } from "@/lib/supabaseServer";
import { journeyReport, type Audience, type EventRow, type JourneyReport, type ViewRow } from "@/lib/analytics/journeyRules";

export const JOURNEY_PERIODS = [1, 7, 30, 90] as const;
/** At most this many rows of each kind are read for one report (the newest first). */
export const JOURNEY_ROW_CAP = 60_000;
const PAGE = 1000;

async function readAll<T>(table: string, columns: string, timeColumn: string, since: string): Promise<{ rows: T[]; capped: boolean }> {
  const rows: T[] = [];
  for (let from = 0; from < JOURNEY_ROW_CAP; from += PAGE) {
    const { data, error } = await supabaseAdmin
      .from(table)
      .select(columns)
      .gte(timeColumn, since)
      .order(timeColumn, { ascending: false })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...((data ?? []) as T[]));
    if (!data || data.length < PAGE) return { rows, capped: false };
  }
  return { rows, capped: true };
}

/** The user ids that count as a business: agency and Enterprise workspace owners, and their team. */
async function businessIds(): Promise<Set<string>> {
  const [owners, members] = await Promise.all([
    supabaseAdmin.from("agency_accounts").select("user_id"),
    supabaseAdmin.from("enterprise_members").select("user_id").eq("status", "active"),
  ]);
  if (owners.error) throw owners.error;
  if (members.error) throw members.error;
  const ids = new Set<string>();
  for (const row of [...(owners.data ?? []), ...(members.data ?? [])]) if (row.user_id) ids.add(row.user_id as string);
  return ids;
}

export async function loadJourneyReport(days: number, audience: Audience): Promise<JourneyReport & { days: number; capped: boolean }> {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const [views, events, businesses] = await Promise.all([
    readAll<ViewRow>("journey_views", "session_id, visitor_id, user_id, path, from_path, seq, active_ms, entered_at, referrer_host, device", "entered_at", since),
    readAll<EventRow>("journey_events", "session_id, visitor_id, user_id, path, name, label, at", "at", since),
    businessIds(),
  ]);
  return { ...journeyReport(views.rows, events.rows, businesses, audience), days, capped: views.capped || events.capped };
}
