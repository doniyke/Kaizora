"use client";

// A brand's own picks, wherever it sees a creator (the directory, a profile, a shortlist): keep them
// in "My creators", invite them to a campaign, and why they're trusted.

import Link from "next/link";
import { useState } from "react";
import { agencyFetch, postJson } from "@/lib/agency/client";
import { formatUsd } from "@/lib/campaigns/catalog";
import { INVITABLE_STATUSES } from "@/lib/campaigns/directoryRules";
import { Pill, primaryButtonClass, secondaryButtonClass } from "./ui";

export interface PastWorkData {
  campaigns: number;
  last_campaign: string | null;
}

export function TrustPills({ onTeam, workedWith, invited }: { onTeam?: boolean; workedWith?: PastWorkData | boolean | null; invited?: boolean }) {
  if (!onTeam && !workedWith && !invited) return null;
  const count = typeof workedWith === "object" && workedWith ? workedWith.campaigns : 0;
  return (
    <div className="flex flex-wrap gap-1.5">
      {invited && <Pill tone="info">You invited them</Pill>}
      {onTeam && <Pill tone="good">One of your creators</Pill>}
      {workedWith && <Pill tone="good">{count > 1 ? `Worked with you · ${count} campaigns` : "Worked with you"}</Pill>}
    </div>
  );
}

export function TeamButton({
  creatorId,
  onTeam,
  onChange,
}: {
  creatorId: string;
  onTeam: boolean;
  onChange: (next: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle() {
    setBusy(true);
    setError(null);
    try {
      await postJson("/api/campaigns/team", { creator_id: creatorId }, onTeam ? "DELETE" : "POST");
      onChange(!onTeam);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex flex-col">
      <button
        className={secondaryButtonClass}
        disabled={busy}
        onClick={toggle}
        aria-pressed={onTeam}
        title={onTeam ? "Take them off your team" : "Campaigns can go to your creators first"}
      >
        {busy ? "Saving…" : onTeam ? "✓ My creator · remove" : "Add to my creators"}
      </button>
      {error && <span className="mt-1 text-[11px] text-red-300">{error}</span>}
    </span>
  );
}

interface CampaignOption {
  id: string;
  name: string;
  brand: string | null;
  status: string;
  status_label: string;
  production?: "creator" | "agent" | "team";
}

type InviteResult =
  | { queued: true; name: string }
  | { queued: false; name: string; status: string; price_cents: number | null; counter_cents: number | null };

function resultMessage(result: InviteResult): string {
  if (result.queued) return `Invited. ${result.name}'s agent prices it as soon as you approve the brief, and they go on the shortlist first.`;
  if (result.status === "ready") return `On the shortlist: their agent agreed ${formatUsd(result.price_cents)}. Hire them from the campaign.`;
  if (result.status === "needs_creator") {
    return `On the shortlist: their agent agreed ${formatUsd(result.price_cents)}. Pick them on the campaign; they confirm within 48 hours.`;
  }
  return `On the shortlist. Their lowest price is ${formatUsd(result.counter_cents)}, above your budget: meet it on the campaign to go ahead.`;
}

/** Pick one of the brand's campaigns (before anyone is hired), or start a new one with this creator. */
export function InviteMenu({ creatorId, creatorName }: { creatorId: string; creatorName: string }) {
  const [open, setOpen] = useState(false);
  const [campaigns, setCampaigns] = useState<CampaignOption[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ campaignId: string; message: string } | null>(null);
  const first = creatorName.split(" ")[0] || "them";

  async function toggle() {
    const next = !open;
    setOpen(next);
    setError(null);
    if (next && campaigns === null) {
      try {
        const data = await agencyFetch<{ campaigns: CampaignOption[] }>("/api/campaigns");
        setCampaigns(
          data.campaigns.filter(
            (campaign) => (INVITABLE_STATUSES as readonly string[]).includes(campaign.status) && (campaign.production ?? "creator") === "creator",
          ),
        );
      } catch (err) {
        setError((err as Error).message);
        setCampaigns([]);
      }
    }
  }

  async function invite(campaignId: string) {
    setBusy(campaignId);
    setError(null);
    try {
      const result = await postJson<InviteResult>(`/api/campaigns/${campaignId}/invite`, { creator_id: creatorId });
      setDone({ campaignId, message: resultMessage(result) });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="w-full">
      <button className={primaryButtonClass} onClick={toggle} aria-expanded={open}>
        Invite to a campaign
      </button>
      {open && (
        <div className="mt-2 space-y-2 rounded-xl border border-white/10 bg-black/40 p-3 text-sm">
          {campaigns === null && <p className="text-xs text-gray-400">Loading your campaigns…</p>}
          {campaigns && campaigns.length === 0 && (
            <p className="text-xs text-gray-400">None of your campaigns is open for a creator right now.</p>
          )}
          {campaigns && campaigns.length > 0 && (
            <ul className="space-y-1.5">
              {campaigns.map((campaign) => (
                <li key={campaign.id} className="flex items-center justify-between gap-2">
                  <span className="min-w-0">
                    <span className="block truncate text-white">{campaign.name}</span>
                    <span className="block text-[11px] text-gray-500">
                      {[campaign.brand, campaign.status_label].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <button
                    className="shrink-0 rounded-full border border-white/15 px-3 py-1 text-xs text-gray-200 hover:border-white/30 hover:text-white disabled:opacity-50"
                    disabled={busy !== null || done?.campaignId === campaign.id}
                    onClick={() => invite(campaign.id)}
                  >
                    {busy === campaign.id ? "Inviting…" : done?.campaignId === campaign.id ? "Invited" : "Invite"}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {done && (
            <p className="text-xs text-emerald-200">
              {done.message}{" "}
              <Link href={`/campaigns/${done.campaignId}`} className="underline hover:text-white">
                Open the campaign
              </Link>
            </p>
          )}
          {error && <p className="text-xs text-red-300">{error}</p>}
          <Link href={`/campaigns/new?invite=${creatorId}`} className="block text-xs text-gray-300 underline-offset-2 hover:text-white hover:underline">
            Start a new campaign with {first} →
          </Link>
        </div>
      )}
    </div>
  );
}
