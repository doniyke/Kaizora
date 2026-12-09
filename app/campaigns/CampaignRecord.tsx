"use client";

// A finished campaign's record (Charles 2026-12-04: "Campaign history needs to be detailed and easy to access"):
// who made it, when each step happened, what it cost, how the pieces went and what the posts did, with
// "Run it again" to reuse it (lib/campaigns/historyRules.ts).

import Link from "next/link";
import { RotateCcw } from "lucide-react";
import type { Milestone, PieceStats, Results } from "@/lib/campaigns/historyRules";
import { money, Panel, secondaryButtonClass } from "./ui";

export interface CampaignRecordData {
  made_by: string;
  timeline: Milestone[];
  days_to_delivery: number | null;
  pieces: PieceStats;
  team: string[];
  /** null: a creator campaign with no paid payment on record; 0: the brand's own work. */
  paid_cents: number | null;
  results: Results;
  ran_again: Array<{ id: string; name: string }>;
}

const compact = (n: number) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);
const when = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

function Fact({ label, value, hint }: { label: string; value: string; hint?: string | null }) {
  return (
    <div className="rounded-xl border border-white/[0.06] bg-black/20 p-3">
      <p className="text-[11px] uppercase tracking-[0.15em] text-gray-500">{label}</p>
      <p className="mt-1 text-lg font-semibold text-white">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-gray-500">{hint}</p>}
    </div>
  );
}

export function CampaignRecord({ campaignId, record }: { campaignId: string; record: CampaignRecordData }) {
  const { pieces, results } = record;
  const numbers = (["views", "likes", "comments", "shares", "saves"] as const).filter((key) => typeof results[key] === "number");
  return (
    <Panel
      title="Campaign record"
      description="Everything about how this campaign went, kept for good."
      actions={
        <Link href={`/campaigns/new?from=${campaignId}`} className={`${secondaryButtonClass} inline-flex items-center gap-1.5`}>
          <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Run it again
        </Link>
      }
    >
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Fact label="Made by" value={record.made_by} />
        <Fact
          label="Brief to delivery"
          value={record.days_to_delivery === null ? "—" : `${record.days_to_delivery} day${record.days_to_delivery === 1 ? "" : "s"}`}
        />
        <Fact label="Pieces" value={`${pieces.approved} of ${pieces.total} approved`} hint={`${pieces.first_time} on the first version`} />
        <Fact
          label="Paid"
          value={record.paid_cents === null ? "—" : record.paid_cents === 0 ? "Nothing" : money(record.paid_cents)}
          hint={record.paid_cents === 0 ? "Made by your own team or agent" : null}
        />
      </div>

      <div className="mt-5 grid gap-5 md:grid-cols-2">
        <div>
          <p className="mb-2 text-xs text-gray-500">Timeline</p>
          <ol className="space-y-2">
            {record.timeline.map((step) => (
              <li key={step.key} className="flex items-baseline justify-between gap-3 text-sm">
                <span className="text-gray-200">{step.label}</span>
                <span className="text-xs text-gray-500">{when(step.at)}</span>
              </li>
            ))}
          </ol>
        </div>
        <div className="space-y-4">
          <div>
            <p className="mb-2 text-xs text-gray-500">How the pieces went</p>
            <p className="text-sm text-gray-300">
              {pieces.versions} version{pieces.versions === 1 ? "" : "s"} sent, {pieces.rounds} round{pieces.rounds === 1 ? "" : "s"} of changes asked for
              {pieces.caught > 0 ? `, ${pieces.caught} caught by the check agent before anyone had to look` : ""}.
            </p>
          </div>
          <div>
            <p className="mb-2 text-xs text-gray-500">What the posts did</p>
            {results.posted === 0 ? (
              <p className="text-sm text-gray-400">Nothing posted from KAIZORA.</p>
            ) : (
              <p className="text-sm text-gray-300">
                {results.posted} post{results.posted === 1 ? "" : "s"}
                {numbers.length > 0 ? `: ${numbers.map((key) => `${compact(results[key]!)} ${key}`).join(", ")}` : ", no numbers reported yet"}.
              </p>
            )}
          </div>
          {record.team.length > 0 && (
            <div>
              <p className="mb-2 text-xs text-gray-500">Your team on it</p>
              <p className="text-sm text-gray-300">{record.team.join(", ")}</p>
            </div>
          )}
          {record.ran_again.length > 0 && (
            <div>
              <p className="mb-2 text-xs text-gray-500">Ran again as</p>
              <ul className="space-y-1 text-sm">
                {record.ran_again.map((next) => (
                  <li key={next.id}>
                    <Link href={`/campaigns/${next.id}`} className="text-white underline-offset-2 hover:underline">
                      {next.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </Panel>
  );
}
