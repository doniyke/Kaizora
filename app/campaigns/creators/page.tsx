"use client";

// The creator directory (Charles 2026-11-17): search the creator network, keep the creators you
// trust in "My creators", and invite any of them to a campaign.

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { agencyFetch } from "@/lib/agency/client";
import { NICHES, PLATFORMS, RATE_KEYS, type Platform, type RateKey } from "@/lib/campaigns/catalog";
import { DIRECTORY_SORTS, RATING_OPTIONS, TURNAROUND_OPTIONS, type DirectorySort } from "@/lib/campaigns/directoryRules";
import { CREATOR_LEVELS, LEVEL_ORDER } from "@/lib/campaigns/reputation";
import { InviteMenu, TeamButton, TrustPills, type PastWorkData } from "../CreatorPicks";
import { CreatorCard, EmptyState, inputClass, Notice, Panel, secondaryButtonClass, type CreatorCardData } from "../ui";

interface NetworkCard extends CreatorCardData {
  open_to_briefs: boolean;
  on_team: boolean;
  team_note: string | null;
  worked_with_you: PastWorkData | null;
}

interface DirectoryPage {
  creators: NetworkCard[];
  total: number;
  next_offset: number | null;
  team_count: number;
}

interface Filters {
  niche: string;
  platform: string;
  makes: string;
  budget: string;
  level: string;
  rating: string;
  turnaround: string;
  sort: DirectorySort;
}

const NO_FILTERS: Filters = { niche: "", platform: "", makes: "", budget: "", level: "", rating: "", turnaround: "", sort: "best" };

export default function CreatorDirectoryPage() {
  return (
    <Suspense>
      <Directory />
    </Suspense>
  );
}

function Directory() {
  const search = useSearchParams();
  const [view, setView] = useState<"all" | "team">(search.get("view") === "team" ? "team" : "all");
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [page, setPage] = useState<{ query: string; data: DirectoryPage } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  // Searching waits for a pause in typing.
  useEffect(() => {
    const timer = setTimeout(() => setQ(typed.trim()), 300);
    return () => clearTimeout(timer);
  }, [typed]);

  const query = useMemo(() => {
    const params = new URLSearchParams();
    if (view === "team") {
      params.set("view", "team");
    } else {
      if (q) params.set("q", q);
      for (const [key, value] of Object.entries(filters)) if (value && !(key === "sort" && value === "best")) params.set(key, value);
    }
    return params.toString();
  }, [view, q, filters]);

  useEffect(() => {
    let cancelled = false;
    agencyFetch<DirectoryPage>(`/api/campaigns/creators?${query}`)
      .then((data) => {
        if (cancelled) return;
        setPage({ query, data });
        setError(null);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [query]);

  const data = page?.query === query ? page.data : null;
  const filtered = view === "all" && (q !== "" || Object.entries(filters).some(([key, value]) => value && !(key === "sort" && value === "best")));

  async function loadMore() {
    if (!data?.next_offset) return;
    setLoadingMore(true);
    try {
      const next = await agencyFetch<DirectoryPage>(`/api/campaigns/creators?${query}${query ? "&" : ""}offset=${data.next_offset}`);
      setPage({ query, data: { ...next, creators: [...data.creators, ...next.creators] } });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoadingMore(false);
    }
  }

  function teamChanged(id: string, onTeam: boolean) {
    if (!page) return;
    const creators =
      view === "team" && !onTeam
        ? page.data.creators.filter((card) => card.id !== id)
        : page.data.creators.map((card) => (card.id === id ? { ...card, on_team: onTeam } : card));
    setPage({ ...page, data: { ...page.data, creators, team_count: Math.max(0, page.data.team_count + (onTeam ? 1 : -1)) } });
  }

  const set = (key: keyof Filters) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setFilters({ ...filters, [key]: event.target.value });

  return (
    <div className="space-y-4 md:space-y-6">
      <Panel
        title="Find creators"
        description="Search every creator open to briefs, keep the ones you trust in My creators, and invite them to a campaign. Their agent agrees a price within their own rates, and you hire them as usual."
      >
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Which creators">
          {(["all", "team"] as const).map((key) => (
            <button
              key={key}
              role="tab"
              aria-selected={view === key}
              onClick={() => setView(key)}
              className={`rounded-full px-4 py-1.5 text-sm transition-colors ${
                view === key ? "bg-white text-black" : "border border-white/15 text-gray-300 hover:text-white"
              }`}
            >
              {key === "all" ? "All creators" : `My creators${page ? ` (${page.data.team_count})` : ""}`}
            </button>
          ))}
        </div>

        {view === "all" && (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="text-sm sm:col-span-2">
              <span className="text-gray-300">Search</span>
              <input className={`${inputClass} mt-1`} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="A name, or what they make" maxLength={80} />
            </label>
            <label className="text-sm">
              <span className="text-gray-300">Niche</span>
              <select className={`${inputClass} mt-1`} value={filters.niche} onChange={set("niche")}>
                <option value="">Any niche</option>
                {Object.entries(NICHES).map(([key, label]) => (
                  <option key={key} value={key}>{label}</option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="text-gray-300">Platform</span>
              <select className={`${inputClass} mt-1`} value={filters.platform} onChange={set("platform")}>
                <option value="">Any platform</option>
                {(Object.keys(PLATFORMS) as Platform[]).map((key) => (
                  <option key={key} value={key}>{PLATFORMS[key].label}</option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="text-gray-300">Makes</span>
              <select className={`${inputClass} mt-1`} value={filters.makes} onChange={set("makes")}>
                <option value="">Anything</option>
                {(Object.keys(RATE_KEYS) as RateKey[]).map((key) => (
                  <option key={key} value={key}>{RATE_KEYS[key].label}</option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="text-gray-300">Budget per piece ($)</span>
              <input className={`${inputClass} mt-1`} type="number" min={1} inputMode="decimal" value={filters.budget} onChange={set("budget")} placeholder="Any" />
              <span className="mt-1 block text-[11px] text-gray-500">Their full price for one piece fits.</span>
            </label>
            <label className="text-sm">
              <span className="text-gray-300">Level</span>
              <select className={`${inputClass} mt-1`} value={filters.level} onChange={set("level")}>
                <option value="">Any level</option>
                {LEVEL_ORDER.filter((level) => level !== "new").map((level) => (
                  <option key={level} value={level}>
                    {CREATOR_LEVELS[level].label}{level === "top_rated" ? "" : " and up"}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="text-gray-300">Brand rating</span>
              <select className={`${inputClass} mt-1`} value={filters.rating} onChange={set("rating")}>
                <option value="">Any rating</option>
                {RATING_OPTIONS.map((value) => (
                  <option key={value} value={value}>{value}★ and up</option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="text-gray-300">Turnaround</span>
              <select className={`${inputClass} mt-1`} value={filters.turnaround} onChange={set("turnaround")}>
                <option value="">Any turnaround</option>
                {TURNAROUND_OPTIONS.map((days) => (
                  <option key={days} value={days}>{days} days or less</option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="text-gray-300">Sort</span>
              <select className={`${inputClass} mt-1`} value={filters.sort} onChange={set("sort")}>
                {(Object.keys(DIRECTORY_SORTS) as DirectorySort[]).map((key) => (
                  <option key={key} value={key}>{DIRECTORY_SORTS[key]}</option>
                ))}
              </select>
            </label>
          </div>
        )}
        {filtered && (
          <button
            className="mt-3 text-xs text-gray-400 hover:text-white"
            onClick={() => {
              setTyped("");
              setQ("");
              setFilters(NO_FILTERS);
            }}
          >
            Clear filters
          </button>
        )}
      </Panel>

      {error && <Notice tone="error">{error}</Notice>}

      {!data ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} className="h-64 bg-white/10" />
          ))}
        </div>
      ) : data.creators.length === 0 ? (
        view === "team" ? (
          <EmptyState title="No creators on your team yet">
            Add the creators you trust from All creators or their profile. A campaign can then go to them first, or only to them.
          </EmptyState>
        ) : (
          <EmptyState title={filtered ? "No creators fit these filters" : "No creators are open to briefs yet"}>
            {filtered ? "Try fewer filters or a bigger budget." : "Check back soon."}
          </EmptyState>
        )
      ) : (
        <>
          <p className="text-xs text-gray-400">
            {view === "team"
              ? `${data.total} creator${data.total === 1 ? "" : "s"} on your team`
              : `${data.total} creator${data.total === 1 ? "" : "s"}${filters.sort === "best" ? ". Your creators and creators you worked with come first." : ""}`}
          </p>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {data.creators.map((card) => (
              <CreatorCard key={card.id} card={card}>
                <div className="space-y-3">
                  <TrustPills onTeam={card.on_team} workedWith={card.worked_with_you} />
                  {card.team_note && <p className="text-xs text-gray-300">“{card.team_note}”</p>}
                  {!card.open_to_briefs && <p className="text-xs text-amber-200">Not taking briefs right now.</p>}
                  <div className="flex flex-wrap items-start gap-2">
                    <TeamButton creatorId={card.id} onTeam={card.on_team} onChange={(next) => teamChanged(card.id, next)} />
                  </div>
                  {card.open_to_briefs && <InviteMenu creatorId={card.id} creatorName={card.display_name} />}
                </div>
              </CreatorCard>
            ))}
          </div>
          {data.next_offset != null && (
            <div className="flex justify-center">
              <button className={secondaryButtonClass} disabled={loadingMore} onClick={loadMore}>
                {loadingMore ? "Loading…" : "Show more creators"}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
