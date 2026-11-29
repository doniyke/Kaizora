"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { agencyFetch, postJson } from "@/lib/agency/client";
import { USAGE_RIGHTS_FLAGS } from "@/lib/agency/classification";
import { FORMAT_LABELS } from "@/lib/agency/deliveryFormat";
import { AddToCollectionDialog } from "../collections/AddToCollection";
import { useAgency } from "../context";
import {
  dangerButtonClass,
  EmptyState,
  HealthBadge,
  inputClass,
  Notice,
  primaryButtonClass,
  ScoreBadge,
  secondaryButtonClass,
} from "../ui";
import { AssetDrawer } from "./AssetDrawer";
import { SendForApproval } from "./SendForApproval";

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
  is_private: boolean;
  status: string;
  thumbnail_url: string | null;
  source_path: string;
  client_name: string | null;
  campaign_name: string | null;
  format_tags: string[];
  /** Approval status (Approvals): none, in_review, changes_requested, approved. */
  review_status?: string;
}

const REVIEW_BADGES: Record<string, { label: string; className: string }> = {
  in_review: { label: "In review", className: "border-amber-400/40 text-amber-200" },
  changes_requested: { label: "Changes asked", className: "border-rose-400/40 text-rose-200" },
  approved: { label: "Approved", className: "border-emerald-400/40 text-emerald-200" },
};

interface ClientCampaigns {
  client: string | null;
  campaigns: Array<{ campaign: string | null; files: number }>;
  files: number;
}

// The API's filter value for files with no client or campaign yet.
const UNASSIGNED = "__unassigned__";
const FORMAT_FILTERS = ["motion", "still", "audio", "9:16", "16:9", "1:1", "4:5", "4k", "1080p"];

interface LibraryPage {
  assets: LibraryCard[];
  total: number;
  limit: number;
  offset: number;
}

const PAGE_SIZE = 48;
const LIVE_REFRESH_MS = 5000;
const FILTER_KEYS = [
  "q",
  "modality",
  "rights",
  "health",
  "listing",
  "visibility",
  "min_score",
  "sort",
  "tag",
  "folder",
  "status",
  "import",
  "client",
  "campaign",
  "format",
  "review",
] as const;

const CHIP_LABELS: Record<string, (value: string) => string> = {
  tag: (value) => `Tag: ${value}`,
  folder: (value) => `Folder: ${value}`,
  status: (value) => `Status: ${value}`,
  import: () => "From one import",
};

type BulkAction = "private" | "listable" | "list" | "unlist" | "reanalyze" | "delete";

interface BulkResult {
  done: number;
  skipped: number;
  reasons: string[];
}

const BULK_DONE: Record<BulkAction, (count: number) => string> = {
  private: (n) => `Marked ${n} private. Any that were listed are off the marketplace.`,
  listable: (n) => `${n} no longer private.`,
  list: (n) => `Queued ${n} for listing.`,
  unlist: (n) => `Took ${n} off the marketplace.`,
  reanalyze: (n) => `Queued ${n} for re-analysis.`,
  delete: (n) => `Deleted ${n}.`,
};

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
  const { account } = useAgency();
  const [assets, setAssets] = useState<LibraryCard[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // ?asset=<id> (from the Agents feed) opens that file straight away.
  const [selected, setSelected] = useState<string | null>(searchParams.get("asset"));
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkNotice, setBulkNotice] = useState<{ tone: "success" | "error" | "info"; text: string } | null>(null);
  const [collecting, setCollecting] = useState(false);
  const [approving, setApproving] = useState(false);
  const [clients, setClients] = useState<ClientCampaigns[]>([]);
  const [settingProject, setSettingProject] = useState(false);
  const [project, setProject] = useState({ client: "", campaign: "" });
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
    async (offset: number, limit = PAGE_SIZE) => {
      const params = new URLSearchParams({ ...filters, limit: String(limit), offset: String(offset) });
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

  // The Client > Campaign options, refreshed whenever the grid reloads.
  useEffect(() => {
    agencyFetch<{ clients: ClientCampaigns[] }>("/api/agency/library/clients")
      .then((data) => setClients(data.clients))
      .catch(() => undefined);
  }, [assets.length, total]);
  const campaignOptions = useMemo(() => {
    const chosen = filters.client;
    const names = new Set<string>();
    for (const entry of clients) {
      if (chosen && chosen !== UNASSIGNED && entry.client !== chosen) continue;
      for (const item of entry.campaigns) if (item.campaign) names.add(item.campaign);
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [clients, filters.client]);

  // While any file on screen is queued or being analyzed, re-read what's
  // loaded every few seconds, quietly, so results appear without a refresh.
  const working = assets.some((asset) => asset.status === "queued" || asset.status === "processing");
  const shown = assets.length;
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(async () => {
      try {
        const page = await fetchPage(0, Math.max(shown, PAGE_SIZE));
        setAssets(page.assets);
        setTotal(page.total);
      } catch {
        // The next tick tries again.
      }
    }, LIVE_REFRESH_MS);
    return () => clearInterval(timer);
  }, [working, shown, fetchPage]);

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

  const activeChips = (["tag", "folder", "status", "import"] as const).filter((key) => filters[key]);

  const togglePicked = (id: string) =>
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const stopSelecting = () => {
    setSelecting(false);
    setPicked(new Set());
  };

  const setProjectForPicked = async (event: FormEvent) => {
    event.preventDefault();
    setBulkBusy(true);
    setBulkNotice(null);
    try {
      const result = await postJson<BulkResult>("/api/agency/library/bulk", {
        action: "set_project",
        ids: Array.from(picked),
        ...(project.client.trim() ? { client_name: project.client } : {}),
        ...(project.campaign.trim() ? { campaign_name: project.campaign } : {}),
      });
      setBulkNotice({ tone: "success", text: `Updated ${result.done.toLocaleString("en-US")}.` });
      setSettingProject(false);
      setProject({ client: "", campaign: "" });
      setPicked(new Set());
      await reload();
    } catch (err) {
      setBulkNotice({ tone: "error", text: (err as Error).message });
    } finally {
      setBulkBusy(false);
    }
  };

  const runBulk = async (action: BulkAction) => {
    const ids = Array.from(picked);
    if (
      action === "delete" &&
      !window.confirm(`Delete ${ids.length} ${ids.length === 1 ? "file" : "files"} and their stored copies? This can't be undone.`)
    ) {
      return;
    }
    setBulkBusy(true);
    setBulkNotice(null);
    try {
      const result = await postJson<BulkResult>("/api/agency/library/bulk", { action, ids });
      const skipped =
        result.skipped > 0
          ? ` ${result.skipped} skipped${result.reasons.length ? `: ${result.reasons.join(" ")}` : "."}`
          : "";
      setBulkNotice({
        tone: result.done > 0 ? "success" : "info",
        text: `${result.done > 0 ? BULK_DONE[action](result.done) : "Nothing changed."}${skipped}`,
      });
      setPicked(new Set());
      await reload();
    } catch (err) {
      setBulkNotice({ tone: "error", text: (err as Error).message });
    } finally {
      setBulkBusy(false);
    }
  };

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
          ["unlisted", "Unlisted"],
          ["blocked", "Held for review"],
        ])}
        {select("client", "Client", [
          ["", "All clients"],
          ...clients
            .filter((entry) => entry.client)
            .map((entry) => [entry.client as string, `${entry.client} (${entry.files})`] as [string, string]),
          [UNASSIGNED, "No client"],
        ])}
        {select("campaign", "Campaign", [
          ["", "All campaigns"],
          ...campaignOptions.map((name) => [name, name] as [string, string]),
          [UNASSIGNED, "No campaign"],
        ])}
        {select("format", "Format", [
          ["", "Any format"],
          ...FORMAT_FILTERS.map((tag) => [tag, FORMAT_LABELS[tag] ?? tag] as [string, string]),
        ])}
        {select("review", "Approval", [
          ["", "Any approval status"],
          ["in_review", "In review"],
          ["changes_requested", "Changes requested"],
          ["approved", "Approved"],
          ["none", "Not sent for approval"],
        ])}
        {select("visibility", "Privacy", [
          ["", "Private or not"],
          ["private", "Private only"],
          ["listable", "Not private"],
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
              {CHIP_LABELS[key](filters[key])} <span aria-hidden>✕</span>
              <span className="sr-only">(remove filter)</span>
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-gray-500" aria-live="polite">
          {loading && assets.length === 0 ? "Loading…" : `${total.toLocaleString("en-US")} ${total === 1 ? "asset" : "assets"}`}
          {selecting && ` · ${picked.size.toLocaleString("en-US")} selected`}
        </p>
        <div className="flex flex-wrap gap-2">
          {selecting && assets.length > 0 && (
            <button
              type="button"
              className="text-xs text-gray-400 hover:text-white"
              onClick={() =>
                setPicked((current) =>
                  current.size === assets.length ? new Set() : new Set(assets.map((asset) => asset.id)),
                )
              }
            >
              {picked.size === assets.length ? "Clear selection" : `Select all ${assets.length.toLocaleString("en-US")} shown`}
            </button>
          )}
          <button
            type="button"
            className={`${secondaryButtonClass} px-3 py-1 text-xs`}
            onClick={() => (selecting ? stopSelecting() : setSelecting(true))}
            aria-pressed={selecting}
          >
            {selecting ? "Done selecting" : "Select"}
          </button>
        </div>
      </div>

      {error && <Notice tone="error">{error}</Notice>}
      {bulkNotice && <Notice tone={bulkNotice.tone}>{bulkNotice.text}</Notice>}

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
          {assets.map((asset) => {
            const isPicked = picked.has(asset.id);
            return (
            <button
              key={asset.id}
              type="button"
              onClick={() => (selecting ? togglePicked(asset.id) : setSelected(asset.id))}
              aria-pressed={selecting ? isPicked : undefined}
              className={`group overflow-hidden rounded-2xl border bg-white/[0.03] text-left transition-colors focus:border-white/20 focus:outline-none ${
                isPicked ? "border-red-500 ring-1 ring-red-500" : "border-white/10 hover:border-white/20"
              }`}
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
                  <span className="absolute left-2 top-2 rounded-full bg-black/70 px-2 py-0.5 text-[11px] text-gray-300">
                    {asset.status === "failed" ? "Failed" : "Analyzing…"}
                  </span>
                )}
                {selecting && (
                  <span
                    className={`absolute left-2 top-2 flex h-5 w-5 items-center justify-center rounded-md border text-[11px] ${
                      isPicked ? "border-red-500 bg-red-500 text-white" : "border-white/40 bg-black/60 text-transparent"
                    }`}
                    aria-hidden
                  >
                    ✓
                  </span>
                )}
                <span className="absolute right-2 top-2 flex flex-col items-end gap-1">
                  {asset.listing_status === "listed" && (
                    <span className="rounded-full bg-red-500/90 px-2 py-0.5 text-[11px] text-white">Listed</span>
                  )}
                  {asset.is_private && (
                    <span className="rounded-full bg-sky-950/90 px-2 py-0.5 text-[11px] text-sky-100" title="Client work: never listed">
                      <span aria-hidden>🔒 </span>Private
                    </span>
                  )}
                </span>
              </div>
              <div className="space-y-1.5 p-2.5">
                <p className="truncate text-xs text-white">{asset.title || asset.file_name}</p>
                <p className="truncate text-[11px] text-gray-500">{asset.content_type || asset.modality}</p>
                {(asset.client_name || asset.campaign_name) && (
                  <p className="truncate text-[11px] text-gray-400" title="Client › Campaign">
                    {[asset.client_name, asset.campaign_name].filter(Boolean).join(" › ")}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-1.5">
                  <ScoreBadge score={asset.score} />
                  {asset.review_status && REVIEW_BADGES[asset.review_status] && (
                    <span className={`rounded-full border px-1.5 py-0.5 text-[11px] ${REVIEW_BADGES[asset.review_status].className}`}>{REVIEW_BADGES[asset.review_status].label}</span>
                  )}
                  {asset.usage_rights_flags.length > 0 && (
                    <span className="text-[11px] text-amber-200" title="Usage rights to check">
                      ! {asset.usage_rights_flags.length} rights
                    </span>
                  )}
                </div>
                {asset.health !== "ok" && <HealthBadge health={asset.health} />}
              </div>
            </button>
            );
          })}
        </div>
      )}

      {assets.length < total && (
        <div className="flex justify-center">
          <button type="button" className={secondaryButtonClass} onClick={loadMore} disabled={loading}>
            {loading ? "Loading…" : `Load more (${(total - assets.length).toLocaleString()} left)`}
          </button>
        </div>
      )}

      {selecting && picked.size > 0 && (
        <div className="sticky bottom-3 z-40 flex flex-wrap items-center gap-2 rounded-2xl border border-white/15 bg-[#0b0f17]/95 p-3 shadow-[0_10px_40px_rgba(0,0,0,0.5)] backdrop-blur">
          <p className="mr-auto text-sm text-white">
            {picked.size.toLocaleString("en-US")} selected
          </p>
          <button type="button" className={primaryButtonClass} disabled={bulkBusy} onClick={() => setCollecting(true)}>
            Add to collection
          </button>
          <button type="button" className={secondaryButtonClass} disabled={bulkBusy} onClick={() => setApproving(true)}>
            Send for approval
          </button>
          <button type="button" className={secondaryButtonClass} disabled={bulkBusy} onClick={() => setSettingProject(true)}>
            Set client
          </button>
          <button type="button" className={secondaryButtonClass} disabled={bulkBusy} onClick={() => runBulk("private")}>
            Mark private
          </button>
          <button type="button" className={secondaryButtonClass} disabled={bulkBusy} onClick={() => runBulk("listable")}>
            Make listable
          </button>
          <button
            type="button"
            className={secondaryButtonClass}
            disabled={bulkBusy || account.vault_mode}
            title={account.vault_mode ? "Private Vault is on, so nothing is listed." : undefined}
            onClick={() => runBulk("list")}
          >
            List
          </button>
          <button type="button" className={secondaryButtonClass} disabled={bulkBusy} onClick={() => runBulk("unlist")}>
            Unlist
          </button>
          <button type="button" className={secondaryButtonClass} disabled={bulkBusy} onClick={() => runBulk("reanalyze")}>
            Re-analyze
          </button>
          <button type="button" className={dangerButtonClass} disabled={bulkBusy} onClick={() => runBulk("delete")}>
            Delete
          </button>
        </div>
      )}

      {selecting && picked.size > 0 && settingProject && (
        <form
          onSubmit={setProjectForPicked}
          className="sticky bottom-24 z-40 grid gap-2 rounded-2xl border border-white/15 bg-[#0b0f17]/95 p-3 backdrop-blur md:grid-cols-[1fr_1fr_auto_auto]"
        >
          <input
            value={project.client}
            onChange={(e) => setProject({ ...project, client: e.target.value })}
            placeholder="Client or brand"
            aria-label="Client or brand"
            className={inputClass}
            maxLength={80}
            list="library-clients"
          />
          <input
            value={project.campaign}
            onChange={(e) => setProject({ ...project, campaign: e.target.value })}
            placeholder="Campaign or project"
            aria-label="Campaign or project"
            className={inputClass}
            maxLength={80}
            list="library-campaigns"
          />
          <datalist id="library-clients">
            {clients.filter((entry) => entry.client).map((entry) => <option key={entry.client} value={entry.client as string} />)}
          </datalist>
          <datalist id="library-campaigns">
            {campaignOptions.map((name) => <option key={name} value={name} />)}
          </datalist>
          <button type="submit" className={primaryButtonClass} disabled={bulkBusy || (!project.client.trim() && !project.campaign.trim())}>
            Apply to {picked.size.toLocaleString("en-US")}
          </button>
          <button type="button" className={secondaryButtonClass} onClick={() => setSettingProject(false)}>
            Cancel
          </button>
          <p className="text-xs text-gray-500 md:col-span-4">A blank field leaves that value as it is.</p>
        </form>
      )}

      {approving && <SendForApproval assetIds={Array.from(picked)} onClose={() => setApproving(false)} />}

      {collecting && (
        <AddToCollectionDialog
          assetIds={Array.from(picked)}
          onClose={() => setCollecting(false)}
          onDone={(message) => setBulkNotice({ tone: "success", text: message })}
        />
      )}

      {selected && (
        <AssetDrawer
          key={selected}
          assetId={selected}
          onClose={() => {
            setSelected(null);
            if (searchParams.get("asset")) setFilter("asset", null);
          }}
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
