"use client";

import { useParams, useRouter } from "next/navigation";
import { Skeleton } from "@/components/ui/skeleton";
import { NICHES, PLATFORMS, type Platform } from "@/lib/campaigns/catalog";
import { LEVEL_ORDER, REVIEW_ASPECTS, type CreatorLevel } from "@/lib/campaigns/reputation";
import {
  AssetTile,
  Avatar,
  EmptyState,
  LevelBadge,
  Notice,
  Panel,
  Pill,
  RatingLine,
  ReviewCard,
  Stars,
  StatTile,
  useLiveData,
  type CreatorCardData,
  type ReviewData,
} from "../../ui";
import { InviteMenu, TeamButton, TrustPills, type PastWorkData } from "../../CreatorPicks";

interface ProfileView {
  card: CreatorCardData;
  bio: string | null;
  open_to_briefs: boolean;
  aspects: Record<keyof typeof REVIEW_ASPECTS, number | null>;
  deliverables_delivered: number;
  levels: Record<CreatorLevel, { label: string; rule: string }>;
  reviews: ReviewData[];
  /** What the signed-in account has to do with this creator. */
  viewer?: { is_self: boolean; on_team: boolean; team_note: string | null; worked_with_you: PastWorkData | null };
}

const percent = (rate: number | null | undefined) => (rate == null ? "—" : `${Math.round(rate * 100)}%`);

export default function CreatorProfilePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { data: view, error, refresh } = useLiveData<ProfileView>(`/api/campaigns/creators/${id}`, () => null);

  if (!view) {
    return error ? (
      <Notice tone="error">{error}</Notice>
    ) : (
      <div className="space-y-4">
        <Skeleton className="h-28 w-full bg-white/10" />
        <Skeleton className="h-64 w-full bg-white/10" />
      </div>
    );
  }

  const { card } = view;
  const level = card.level ?? "new";
  const stars = [5, 4, 3, 2, 1].map((value) => ({
    value,
    count: view.reviews.filter((review) => review.overall === value).length,
  }));

  return (
    <div className="space-y-4 md:space-y-6">
      <button onClick={() => router.back()} className="text-xs text-gray-400 hover:text-white">
        ← Back
      </button>

      <header className="flex flex-col gap-4 md:flex-row md:items-start">
        <Avatar name={card.display_name} url={card.avatar_url} size={72} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl md:text-3xl font-semibold">{card.display_name}</h1>
            {card.kind === "studio" && <Pill>Studio</Pill>}
            <LevelBadge level={level} label={card.level_label ?? level} />
          </div>
          {card.headline && <p className="mt-1 text-sm text-gray-300">{card.headline}</p>}
          <div className="mt-2">
            <RatingLine average={card.rating_average} count={card.rating_count} />
          </div>
          <p className="mt-2 text-xs text-gray-500">
            {[
              card.location,
              card.languages.length > 0 ? card.languages.join(", ") : null,
              `${card.turnaround_days}-day turnaround`,
              view.open_to_briefs ? "Open to briefs" : "Not taking briefs right now",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {card.platforms.map((platform) => (
              <Pill key={platform} tone="info">
                {PLATFORMS[platform as Platform]?.label ?? platform}
                {card.social_handles[platform] ? ` ${card.social_handles[platform]}` : ""}
              </Pill>
            ))}
            {card.niches.map((niche) => (
              <Pill key={niche}>{NICHES[niche] ?? niche}</Pill>
            ))}
          </div>
        </div>
      </header>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="Track record">
        <StatTile label="Campaigns delivered" value={card.completed_campaigns} note="Paid and approved on KAIZORA" />
        <StatTile label="On time" value={percent(card.on_time_rate)} note="Delivered by the due date" />
        <StatTile
          label="Approved first time"
          value={percent(card.first_pass_rate)}
          note={view.deliverables_delivered > 0 ? `Of ${view.deliverables_delivered} deliverables` : "No deliverables yet"}
        />
        <StatTile label="Would hire again" value={percent(card.hire_again_rate)} note="From brand reviews" />
      </section>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px] md:gap-6">
        <div className="min-w-0 space-y-4 md:space-y-6">
          {view.bio && (
            <Panel title="About">
              <p className="whitespace-pre-line text-sm text-gray-300">{view.bio}</p>
            </Panel>
          )}

          <Panel
            title="Brand reviews"
            description="Only a brand that hired this creator and approved the work can review them, once per campaign."
          >
            {view.reviews.length === 0 ? (
              <EmptyState title="No reviews yet">
                {card.completed_campaigns > 0
                  ? "The brands they've delivered for haven't reviewed them yet."
                  : "Reviews appear here after their first delivered campaign."}
              </EmptyState>
            ) : (
              <div className="space-y-4">
                <div className="grid gap-4 rounded-xl border border-white/10 bg-white/[0.02] p-4 sm:grid-cols-2">
                  <div className="space-y-1">
                    {stars.map(({ value, count }) => (
                      <div key={value} className="flex items-center gap-2 text-xs">
                        <span className="w-10 text-gray-400">{value} star{value === 1 ? "" : "s"}</span>
                        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
                          <span
                            className="block h-full rounded-full bg-amber-300"
                            style={{ width: `${(count / view.reviews.length) * 100}%` }}
                          />
                        </span>
                        <span className="w-6 text-right text-gray-500">{count}</span>
                      </div>
                    ))}
                  </div>
                  <dl className="space-y-1.5 text-xs">
                    {(Object.keys(REVIEW_ASPECTS) as Array<keyof typeof REVIEW_ASPECTS>).map((key) => (
                      <div key={key} className="flex items-center justify-between gap-2">
                        <dt className="text-gray-400">{REVIEW_ASPECTS[key].label}</dt>
                        <dd className="flex items-center gap-1.5">
                          {view.aspects[key] != null ? (
                            <>
                              <Stars value={view.aspects[key]!} size={12} />
                              <span className="w-7 text-right text-gray-200">{view.aspects[key]!.toFixed(1)}</span>
                            </>
                          ) : (
                            <span className="text-gray-500">—</span>
                          )}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
                {view.reviews.map((review) => (
                  <ReviewCard key={review.id} review={review} creatorName={card.display_name.split(" ")[0]} />
                ))}
              </div>
            )}
          </Panel>
        </div>

        <aside className="space-y-4 md:space-y-6">
          {view.viewer && !view.viewer.is_self && (
            <Panel
              title="Work with them"
              description={
                view.viewer.worked_with_you
                  ? `You approved their work${view.viewer.worked_with_you.last_campaign ? ` on ${view.viewer.worked_with_you.last_campaign}` : ""}, so the matching agent puts them first on your shortlists.`
                  : "Keep them in My creators, and a campaign can go to them first. Or invite them to one now."
              }
            >
              <div className="space-y-3">
                <TrustPills onTeam={view.viewer.on_team} workedWith={view.viewer.worked_with_you} />
                {view.viewer.team_note && <p className="text-xs text-gray-300">Your note: “{view.viewer.team_note}”</p>}
                <TeamButton creatorId={card.id} onTeam={view.viewer.on_team} onChange={() => refresh()} />
                {view.open_to_briefs ? (
                  <InviteMenu creatorId={card.id} creatorName={card.display_name} />
                ) : (
                  <p className="text-xs text-amber-200">Not taking briefs right now, so they can&apos;t be invited.</p>
                )}
              </div>
            </Panel>
          )}

          <Panel title="Level" description="Worked out by KAIZORA from delivered campaigns and brand reviews — not bought, not self-declared.">
            <ol className="space-y-2">
              {LEVEL_ORDER.map((key) => {
                const reached = LEVEL_ORDER.indexOf(key) <= LEVEL_ORDER.indexOf(level);
                return (
                  <li key={key} className={`rounded-lg border p-2.5 ${key === level ? "border-white/[0.08] bg-[#121214]" : "border-white/5"}`}>
                    <div className="flex items-center justify-between gap-2">
                      <LevelBadge level={key} label={view.levels[key].label} />
                      {reached && <span className="text-[11px] text-emerald-300">{key === level ? "Current" : "✓"}</span>}
                    </div>
                    <p className="mt-1 text-[11px] text-gray-500">{view.levels[key].rule}</p>
                  </li>
                );
              })}
            </ol>
          </Panel>

          {card.worked_with && card.worked_with.length > 0 && (
            <Panel title="Brands they've worked with" description="Brands that reviewed them and agreed to be named.">
              <div className="flex flex-wrap gap-1.5">
                {card.worked_with.map((brand) => (
                  <Pill key={brand}>{brand}</Pill>
                ))}
              </div>
            </Panel>
          )}

          {card.portfolio.length > 0 && (
            <Panel title="Portfolio">
              <div className="grid grid-cols-3 gap-1.5">
                {card.portfolio.map((item) => (
                  <div key={item.id} className="aspect-square overflow-hidden rounded-lg border border-white/10 bg-white/[0.04]" title={item.title}>
                    <AssetTile media={item.media} title={item.title} label={item.content_type} />
                  </div>
                ))}
              </div>
            </Panel>
          )}
        </aside>
      </div>
    </div>
  );
}
