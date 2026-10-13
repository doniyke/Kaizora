"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { agencyFetch } from "@/lib/agency/client";
import { USAGE_RIGHTS_FLAGS } from "@/lib/agency/classification";
import { EmptyState, HealthBadge, inputClass, Notice, ScoreBadge, secondaryButtonClass } from "../ui";
import { AssetDrawer } from "./AssetDrawer";

interface LibraryCard {
  id: string;
  title: string | null;
  file_name: string;
  modality: string;
  content_type: string | null;
  usage_rights_flags: string[];
  score: number | null;
  health: string;
  listing_status: string;
  status: string;
  thumbnail_url: string | null;
  source_path: string;
}

interface LibraryPage {
  assets: LibraryCard[];
  total: number;
  limit: number;
  offset: number;
}

const PAGE_SIZE = 48;
const FILTER_KEYS = ["q", "modality", "rights", "health", "listing", "min_score", "sort", "tag", "folder", "status"] as const;

const MODALITY_ICONS: Record<string, string> = {
  image: "🖼",
  video: "🎬",
  audio: "🎧",
  text: "📝",
  document: "📄",
  other: "📦",
};

function LibraryBrowser() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [assets, setAssets] = useState<LibraryCard[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState(searchParams.get("q") ?? "");

  const filters = useMemo(() => {
    const out: Record<string, string> = {};
    for (const key of FILTER_KEYS) {
      const value = searchParams.get(key);
      if (value) out[key] = value;
    }
    return out;
  }, [searchParams]);

  const setFilter = useCallback(
    (key: string, value: string | null) => {
      const params = new URLSearchParams(searchParams.toString());
      if (value) params.set(key, value);
      else params.delete(key);
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  const fetchPage = useCallback(
    async (offset: number) => {
      const params = new URLSearchParams({ ...filters, limit: String(PAGE_SIZE), offset: String(offset) });
      return agencyFetch<LibraryPage>(`/api/agency/library?${params.toString()}`);
    },
    [filters],
  );

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const page = await fetchPage(0);
      setAssets(page.assets);
      setTotal(page.total);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [fetchPage]);

  useEffect(() => {
    reload();
  }, [reload]);

  // Debounced free-text search.
  useEffect(() => {
    const current = searchParams.get("q") ?? "";
    if (query === current) return;
    const timer = setTimeout(() => setFilter("q", query.trim() || null), 350);
    return () => clearTimeout(timer);
  }, [query, searchParams, setFilter]);

  const loadMore = async () => {
    setLoading(true);
    try {
      const page = await fetchPage(assets.length);
      setAssets((current) => [...current, ...page.assets]);
      setTotal(page.total);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const select = (key: string, label: string, options: Array<[string, string]>) => (
    <label className="text-xs text-gray-500">
      <span className="sr-only">{label}</span>
      <select
        aria-label={label}
        value={filters[key] ?? ""}
        onChange={(event) => setFilter(key, event.target.value || null)}
        className={`${inputClass} w-auto min-w-34`}
      >
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );

  const activeChips = (["tag", "folder", "status"] as const).filter((key) => filters[key]);

  return (
    <div className="space-y-4">
      {/* One filter row above the results. */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search titles, tags, folders…"
          className={`${inputClass} min-w-56 flex-1`}
          aria-label="Search the library"
        />
        {select("modality", "Type", [
          ["", "All types"],
          ["image", "Images"],
          ["video", "Video"],
          ["audio", "Audio"],
          ["text", "Text & docs"],
          ["other", "Other"],
        ])}
        {select("min_score", "Score", [
          ["", "Any score"],
          ["60", "60+"],
          ["80", "80+"],
          ["90", "90+"],
        ])}
        {select("rights", "Usage rights", [
          ["", "Any rights status"],
          ["none", "No rights flags"],
          ["any", "Has rights flags"],
          ...Object.entries(USAGE_RIGHTS_FLAGS).map(([key, label]) => [key, label] as [string, string]),
        ])}
        {select("health", "Health", [
          ["", "Any health"],
          ["flagged", "Needs attention"],
          ["repaired", "Repaired"],
          ["ok", "Healthy"],
          ["unchecked", "Not audited yet"],
        ])}
        {select("listing", "Listing", [
          ["", "Listed or not"],
          ["listed", "Listed"],
          ["not_listed", "Not listed"],
          ["blocked", "Held for review"],
        ])}
        {select("sort", "Sort", [
          ["", "Newest"],
          ["score", "Highest score"],
          ["name", "Name"],
        ])}
      </div>

      {activeChips.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {activeChips.map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key, null)}
              className="rounded-full border border-red-500/40 px-3 py-1 text-xs text-red-200 hover:bg-red-500/10"
            >
              {key}: {filters[key]} ✕
            </button>
          ))}
        </div>
      )}

      <p className="text-xs text-gray-500" aria-live="polite">
        {loading && assets.length === 0 ? "Loading…" : `${total.toLocaleString()} ${total === 1 ? "asset" : "assets"}`}
      </p>

      {error && <Notice tone="error">{error}</Notice>}

      {loading && assets.length === 0 ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {Array.from({ length: 12 }).map((_, i) => (
            <Skeleton key={i} className="aspect-square bg-white/10" />
          ))}
        </div>
      ) : assets.length === 0 ? (
        <EmptyState title="No assets match">Try clearing a filter, or import more of your library.</EmptyState>
      ) : (
        <div className={`grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 ${loading ? "opacity-60" : ""}`}>
          {assets.map((asset) => (
            <button
              key={asset.id}
              type="button"
              onClick={() => setSelected(asset.id)}
              className="group overflow-hidden rounded-2xl border border-white/10 bg-white/[0.03] text-left transition-colors hover:border-red-500/50 focus:border-red-500 focus:outline-none"
            >
              <div className="relative flex aspect-square items-center justify-center bg-black/50">
                {asset.thumbnail_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={asset.thumbnail_url} alt="" loading="lazy" className="h-full w-full object-cover" />
                ) : (
                  <span className="text-3xl opacity-60" aria-hidden>
                    {MODALITY_ICONS[asset.modality] ?? "📦"}
                  </span>
                )}
                {asset.status !== "ready" && (
                  <span className="absolute left-2 top-2 rounded-full bg-black/70 px-2 py-0.5 text-[10px] text-gray-300">
                    {asset.status === "failed" ? "Failed" : "Analysing…"}
                  </span>
                )}
                {asset.listing_status === "listed" && (
                  <span className="absolute right-2 top-2 rounded-full bg-red-500/90 px-2 py-0.5 text-[10px] text-white">Listed</span>
                )}
              </div>
              <div className="space-y-1.5 p-2.5">
                <p className="truncate text-xs text-white">{asset.title || asset.file_name}</p>
                <p className="truncate text-[11px] text-gray-500">{asset.content_type || asset.modality}</p>
                <div className="flex flex-wrap items-center gap-1.5">
                  <ScoreBadge score={asset.score} />
                  {asset.usage_rights_flags.length > 0 && (
                    <span className="text-[11px] text-amber-200" title="Usage rights to check">
                      ! {asset.usage_rights_flags.length} rights
                    </span>
                  )}
                </div>
                {asset.health !== "ok" && <HealthBadge health={asset.health} />}
              </div>
            </button>
          ))}
        </div>
      )}

      {assets.length < total && (
        <div className="flex justify-center">
          <button type="button" className={secondaryButtonClass} onClick={loadMore} disabled={loading}>
            {loading ? "Loading…" : `Load more (${(total - assets.length).toLocaleString()} left)`}
          </button>
        </div>
      )}

      {selected && (
        <AssetDrawer
          key={selected}
          assetId={selected}
          onClose={() => setSelected(null)}
          onChanged={reload}
          onFilterTag={(tag) => {
            setSelected(null);
            setFilter("tag", tag);
          }}
        />
      )}
    </div>
  );
}

export default function AgencyLibraryPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64 w-full bg-white/10" />}>
      <LibraryBrowser />
    </Suspense>
  );
}
