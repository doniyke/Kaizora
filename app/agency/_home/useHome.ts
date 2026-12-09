"use client";

import { useEffect, useState } from "react";
import { agencyFetch } from "@/lib/agency/client";
import type { ConversationMessage } from "@/app/components/enterprise/AgentConversation";
import type { AgentMove, HomeCampaign, HomePermissions, Milestone, NeedsYouItem, NextMove, ThreadNote } from "@/lib/enterprise/homeRules";

export interface HomeData {
  role: string;
  permissions: HomePermissions;
  counts: { running: number; finished: number; pieces_approved: number; pieces_total: number; agent_moves_this_week: number };
  campaigns: Array<HomeCampaign & { status_label: string; milestones: Milestone[]; next: NextMove }>;
  needs_you: NeedsYouItem[];
  conversations: Array<{
    id: string;
    campaign_id: string;
    campaign_name: string;
    creator: { name: string; avatar_url: string | null; level: string | null };
    status: string;
    status_label: string;
    match_score: number;
    reasons: string[];
    total_cents: number | null;
    counter_cents: number | null;
    messages: ConversationMessage[];
  }>;
  moves: Array<AgentMove & { times: number }>;
  /** The latest messages in the campaigns' threads. */
  messages: Array<ThreadNote & { mine: boolean; mentions_you: boolean }>;
}

/** How often the home checks for the agents' new moves while it's open. */
const REFRESH_MS = 30_000;

/** The home's data, kept fresh while the page is open, and when it was loaded (due dates count from then). */
export function useHome(): { data: HomeData | null; error: string | null; now: number } {
  const [data, setData] = useState<HomeData | null>(null);
  const [now, setNow] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      agencyFetch<HomeData>("/api/agency/home")
        .then((next) => {
          if (cancelled) return;
          setNow(Date.now());
          setData(next);
          setError(null);
        })
        .catch((err: Error) => {
          if (!cancelled) setError(err.message);
        });
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  return { data, error, now };
}
