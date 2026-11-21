"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowLeftRight, FileText, Film, Image as ImageIcon, Loader2, Music, Plus, Search, Trash2 } from "lucide-react";
import type { DecisionLayerHistoryEntry } from "@/lib/decisionLayerHistory";
import { MEDIA_FILTERS, errorMessage, formatEntryDate, historyFetch } from "@/app/components/decision-layer/historyClient";
import { Page, VERDICT, tone } from "@/app/decision-layer/DecisionResults";

/**
 * Past decisions, in the Decision Layer's look (Charles 2026-11-19: "Update the UI of the history page
 * as well"). One card per decision with what a creator compares runs by: what it was, the verdict, the
 * readiness and the first fixes, the full decision one click away. Pages back to the first one (see
 * the migration for why there is no retention cut-off).
 */

interface HistoryResponse {
  entries: DecisionLayerHistoryEntry[];
  nextCursor: string | null;
}

/**
 * A loaded page of results, stamped with the query that produced it. Loading is then derived ("what I
 * hold isn't what I asked for"), which also settles out-of-order replies: a slow reply for an abandoned
 * filter is stamped with a key nothing is waiting on.
 */
interface LoadedPage extends HistoryResponse {
  key: string;
  error: string;
}

const KIND_ICON = { video: Film, audio: Music, image: ImageIcon, text: FileText } as const;

export default function DecisionLayerHistoryPage() {
  const router = useRouter();

  const [media, setMedia] = useState("");
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");

  const [page, setPage] = useState<LoadedPage | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [actionError, setActionError] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [deleting, setDeleting] = useState<string | null>(null);

  // Typing shouldn't fire a request per keystroke.
  useEffect(() => {
    const timeout = setTimeout(() => setAppliedSearch(search.trim()), 300);
    return () => clearTimeout(timeout);
  }, [search]);

  const queryKey = useMemo(() => {
    const params = new URLSearchParams();
    if (media) params.set("media", media);
    if (appliedSearch) params.set("q", appliedSearch);
    return params.toString();
  }, [media, appliedSearch]);

  useEffect(() => {
    let active = true;
    historyFetch<HistoryResponse>(`/api/decision-layer/history?${queryKey}`)
      .then((data) => {
        if (active) setPage({ key: queryKey, ...data, error: "" });
      })
      .catch((e) => {
        if (active) setPage({ key: queryKey, entries: [], nextCursor: null, error: errorMessage(e) });
      });
    return () => {
      active = false;
    };
  }, [queryKey]);

  const loading = page?.key !== queryKey;
  const entries = loading ? [] : page.entries;
  const cursor = loading ? null : page.nextCursor;
  const error = (loading ? "" : page.error) || actionError;
  const filtered = Boolean(appliedSearch || media);

  const loadMore = async () => {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    setActionError("");
    try {
      const params = new URLSearchParams(queryKey);
      params.set("before", cursor);
      const data = await historyFetch<HistoryResponse>(`/api/decision-layer/history?${params}`);
      setPage((previous) => (previous ? { ...previous, entries: [...previous.entries, ...data.entries], nextCursor: data.nextCursor } : previous));
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  };

  const toggleSelected = (id: string) => {
    setSelected((previous) => {
      if (previous.includes(id)) return previous.filter((entryId) => entryId !== id);
      // Two at a time: a third pick replaces the older of the pair rather than silently doing nothing.
      return previous.length < 2 ? [...previous, id] : [previous[1], id];
    });
  };

  const remove = async (id: string) => {
    if (!window.confirm("Delete this decision from your history?")) return;
    setDeleting(id);
    setActionError("");
    try {
      await historyFetch(`/api/decision-layer/history/${id}`, { method: "DELETE" });
      setPage((previous) => (previous ? { ...previous, entries: previous.entries.filter((entry) => entry.id !== id) } : previous));
      setSelected((previous) => previous.filter((entryId) => entryId !== id));
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setDeleting(null);
    }
  };

  return (
    <>
      <Page>
        <div className="mx-auto max-w-5xl">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Link href="/decision-layer" className="inline-flex items-center gap-1.5 text-[12px] text-gray-400 hover:text-white transition-colors">
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Decision Layer
            </Link>
            <Link
              href="/decision-layer"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/10 px-3 text-[12px] text-gray-200 hover:border-white/25 hover:text-white transition-colors"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden /> New decision
            </Link>
          </div>

          <h1 className="text-3xl md:text-4xl font-semibold tracking-tight mt-6 font-semibold sm:text-[30px]">Past decisions</h1>
          <p className="mt-1.5 text-[13px] text-gray-400">Every decision you&apos;ve run, back to your first one. Open one to see it in full and talk it through with the agent.</p>

          {/* Filters */}
          <div className="mt-6 flex flex-wrap items-center gap-2">
            <div role="radiogroup" aria-label="Kind of content" className="flex flex-wrap items-center gap-1.5">
              {MEDIA_FILTERS.map((filter) => {
                const on = media === filter.value;
                return (
                  <button
                    key={filter.value}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setMedia(filter.value)}
                    className={`h-8 rounded-full border px-3 text-[12px] transition-colors ${
                      on ? "border-white/[0.08] bg-rose-500/15 text-white" : "border-white/10 bg-[#151517] text-gray-300 hover:border-white/25 hover:text-white"
                    }`}
                  >
                    {filter.label}
                  </button>
                );
              })}
            </div>
            <label className="ml-auto flex h-9 w-full items-center gap-2 rounded-lg border border-white/10 bg-[#151517] px-3 focus-within:border-white/25 sm:w-64">
              <Search className="h-3.5 w-3.5 shrink-0 text-gray-500" aria-hidden />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search by name"
                aria-label="Search by name"
                className="min-w-0 flex-1 bg-transparent text-[13px] text-white placeholder:text-gray-500 focus:outline-none"
              />
            </label>
          </div>

          {error && <div className="mt-5 rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-[12px] text-rose-200">{error}</div>}

          <div className="mt-5">
            {loading ? (
              <div className="space-y-3">
                {[0, 1, 2].map((index) => (
                  <div key={index} className="h-32 animate-pulse rounded-2xl border border-white/6 bg-[#111113]/85" />
                ))}
              </div>
            ) : entries.length === 0 ? (
              <div className="rounded-2xl border border-white/8 bg-[#111113]/85 p-8 text-center">
                <p className="text-sm text-gray-200">{filtered ? "Nothing matches that filter." : "No decisions saved yet."}</p>
                <p className="mt-1 text-[12px] text-gray-500">{filtered ? "Try a different name or kind of content." : "Run a decision and it will be kept here for good."}</p>
              </div>
            ) : (
              <div className="space-y-3">
                {entries.map((entry) => {
                  const verdict = entry.decision ? VERDICT[entry.decision] : null;
                  const isSelected = selected.includes(entry.id);
                  const Icon = KIND_ICON[entry.media_type] ?? FileText;
                  const score = entry.readiness_score;
                  // Confidence is shown only where it says something the readiness doesn't (a video's was the same number).
                  const confidence = entry.confidence !== null && entry.confidence !== score ? entry.confidence : null;
                  return (
                    <article
                      key={entry.id}
                      className={`rounded-2xl border p-4 transition-colors sm:p-5 ${
                        isSelected ? "border-white/[0.08] bg-[#121214]" : "border-white/8 bg-[#111113]/85 hover:border-white/20"
                      }`}
                    >
                      <div className="flex items-start gap-4">
                        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/6 text-gray-300">
                          <Icon className="h-4.5 w-4.5" aria-hidden />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            {verdict && <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${verdict.chip}`}>{verdict.label}</span>}
                            <span className="text-[11px] capitalize text-gray-500">{entry.media_type}</span>
                            <span className="text-[11px] text-gray-500">· {formatEntryDate(entry.created_at)}</span>
                          </div>
                          <Link href={`/decision-layer/history/${entry.id}`} className="mt-1.5 block truncate text-[15px] font-medium text-white hover:text-rose-200">
                            {entry.content_name}
                          </Link>
                          {entry.headline && <p className="mt-0.5 line-clamp-2 text-[12px] text-gray-400">{entry.headline}</p>}
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="text-[11px] uppercase tracking-wider text-gray-500">Readiness</p>
                          <p className={`text-2xl font-semibold tabular-nums ${score === null ? "text-gray-500" : tone(score)}`}>
                            {score === null ? "—" : score}
                            {score !== null && <span className="text-sm text-gray-500">/100</span>}
                          </p>
                          {confidence !== null && (
                            <p className="text-[11px] text-gray-500" title="How sure the model was about this call">
                              {confidence}% sure
                            </p>
                          )}
                        </div>
                      </div>

                      {entry.key_recommendations.length > 0 && (
                        <ol className="mt-4 space-y-1.5 border-t border-white/6 pt-3">
                          {entry.key_recommendations.map((recommendation, index) => (
                            <li key={index} className="flex gap-2.5 text-[12px] leading-relaxed text-gray-300">
                              <span className="mt-0.5 grid h-4.5 w-4.5 shrink-0 place-items-center rounded-full bg-rose-500/15 text-[11px] font-semibold tabular-nums text-rose-200">{index + 1}</span>
                              <span className="min-w-0">{recommendation}</span>
                            </li>
                          ))}
                        </ol>
                      )}

                      <div className="mt-4 flex flex-wrap items-center gap-2">
                        <Link
                          href={`/decision-layer/history/${entry.id}`}
                          className="inline-flex h-8 items-center rounded-lg bg-rose-600 px-3.5 text-[12px] font-medium text-white hover:bg-rose-500 transition-colors"
                        >
                          Open
                        </Link>
                        <button
                          type="button"
                          onClick={() => toggleSelected(entry.id)}
                          aria-pressed={isSelected}
                          className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-[12px] transition-colors ${
                            isSelected ? "border-white/[0.08] bg-rose-500/15 text-white" : "border-white/10 bg-[#151517] text-gray-300 hover:border-white/25 hover:text-white"
                          }`}
                        >
                          <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden />
                          {isSelected ? "Selected" : "Compare"}
                        </button>
                        <button
                          type="button"
                          onClick={() => remove(entry.id)}
                          disabled={deleting === entry.id}
                          className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] text-gray-500 hover:text-rose-300 disabled:opacity-50 transition-colors"
                        >
                          {deleting === entry.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Trash2 className="h-3.5 w-3.5" aria-hidden />}
                          {deleting === entry.id ? "Deleting" : "Delete"}
                        </button>
                      </div>
                    </article>
                  );
                })}

                {cursor && (
                  <button
                    type="button"
                    onClick={loadMore}
                    disabled={loadingMore}
                    className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#151517] text-[13px] text-gray-300 hover:border-white/25 hover:text-white disabled:opacity-50 transition-colors"
                  >
                    {loadingMore && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                    {loadingMore ? "Loading" : "Load older decisions"}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </Page>

      {/* Compare tray: only once a decision is picked. */}
      {selected.length > 0 && (
        <div className="fixed inset-x-0 bottom-4 z-30 mx-auto w-full max-w-5xl px-4">
          <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-[#151517]/95 px-4 py-3 shadow-[0_10px_40px_rgba(0,0,0,0.5)] backdrop-blur">
            <p className="text-[12px] text-gray-300">{selected.length === 1 ? "Pick one more decision to compare." : "Two decisions selected."}</p>
            <button type="button" onClick={() => setSelected([])} className="ml-auto text-[12px] text-gray-500 hover:text-white">
              Clear
            </button>
            <button
              type="button"
              disabled={selected.length !== 2}
              onClick={() => router.push(`/decision-layer/history/compare?a=${selected[0]}&b=${selected[1]}`)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-600 px-4 text-[13px] font-medium text-white hover:bg-rose-500 disabled:bg-white/10 disabled:text-gray-400 transition-colors"
            >
              <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden />
              Compare
            </button>
          </div>
        </div>
      )}
    </>
  );
}
