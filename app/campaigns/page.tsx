"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { agencyFetch } from "@/lib/agency/client";
import { PLATFORMS, type Platform } from "@/lib/campaigns/catalog";
import { EmptyState, money, Notice, Panel, Pill, primaryButtonClass, relativeTime } from "./ui";

interface CampaignListItem {
  id: string;
  name: string;
  brand: string | null;
  status: string;
  status_label: string;
  stage: string | null;
  autopilot: boolean;
  budget_cents: number;
  due_date: string | null;
  platforms: string[];
  deliverables: { total: number; approved: number; review: number };
  created_at: string;
}

/** Statuses where the brand is the one who has to do something. */
const NEEDS_BRAND = new Set(["brief_review", "choosing", "awaiting_payment"]);

export default function CampaignsPage() {
  const [campaigns, setCampaigns] = useState<CampaignListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    agencyFetch<{ campaigns: CampaignListItem[] }>("/api/campaigns")
      .then((data) => setCampaigns(data.campaigns))
      .catch((err: Error) => setError(err.message));
  }, []);

  const needsYou = (campaigns ?? []).filter(
    (campaign) => NEEDS_BRAND.has(campaign.status) || campaign.deliverables.review > 0,
  );

  return (
    <div className="space-y-4 md:space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-gray-400">
          Agents write the brief, shortlist the three best-fit creators — ranked on fit, budget, track record and brand
          reviews — and agree a price with each creator&apos;s agent, so every option is ready to hire. They check every
          delivery against the platform and post the approved work. You approve the brief, pick the creator, sign off the
          final cut and rate their work.
        </p>
        <Link href="/campaigns/new" className={primaryButtonClass}>
          New campaign
        </Link>
      </div>

      {error && <Notice tone="error">{error}</Notice>}

      {campaigns === null && !error ? (
        <div className="space-y-3">
          <Skeleton className="h-20 w-full bg-white/10" />
          <Skeleton className="h-20 w-full bg-white/10" />
        </div>
      ) : campaigns && campaigns.length === 0 ? (
        <EmptyState title="No campaigns yet">
          Start one: say what you&apos;re promoting, what you need made and your budget. The brief agent drafts the
          brief in a minute or two.
        </EmptyState>
      ) : (
        <>
          {needsYou.length > 0 && (
            <Panel title="Waiting on you">
              <ul className="divide-y divide-white/5">
                {needsYou.map((campaign) => (
                  <li key={campaign.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <Link href={`/campaigns/${campaign.id}`} className="text-sm text-white hover:text-red-200">
                      {campaign.name}
                    </Link>
                    <span className="text-xs text-amber-200">
                      {campaign.deliverables.review > 0
                        ? `${campaign.deliverables.review} deliver${campaign.deliverables.review === 1 ? "y" : "ies"} to review`
                        : campaign.status_label}
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          <Panel title="All campaigns">
            <ul className="divide-y divide-white/5">
              {(campaigns ?? []).map((campaign) => (
                <li key={campaign.id}>
                  <Link
                    href={`/campaigns/${campaign.id}`}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 hover:bg-white/[0.02]"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm text-white">{campaign.name}</p>
                      <p className="mt-0.5 text-xs text-gray-500">
                        {[
                          campaign.brand,
                          campaign.platforms.map((platform) => PLATFORMS[platform as Platform]?.label ?? platform).join(", "),
                          money(campaign.budget_cents),
                          campaign.due_date ? `due ${campaign.due_date}` : null,
                          `created ${relativeTime(campaign.created_at)}`,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {campaign.autopilot && <Pill tone="info">Autopilot</Pill>}
                      {campaign.deliverables.total > 0 && (
                        <span className="text-xs text-gray-400">
                          {campaign.deliverables.approved}/{campaign.deliverables.total} approved
                        </span>
                      )}
                      <Pill
                        tone={
                          campaign.status === "cancelled"
                            ? "bad"
                            : campaign.status === "completed" || campaign.status === "delivered"
                              ? "good"
                              : NEEDS_BRAND.has(campaign.status)
                                ? "warn"
                                : "neutral"
                        }
                      >
                        {campaign.status_label}
                      </Pill>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </Panel>
        </>
      )}
    </div>
  );
}
