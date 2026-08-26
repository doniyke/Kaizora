"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowsLeftRight, MagnifyingGlass, Trash } from "phosphor-react";
import type { DecisionLayerHistoryEntry } from "@/lib/decisionLayerHistory";
import {
  DECISION_LABELS,
  MEDIA_FILTERS,
  errorMessage,
  formatEntryDate,
  historyFetch,
} from "@/app/components/decision-layer/historyClient";
import { decisionTone } from "@/app/components/decision-layer/SavedEvaluationView";

/**
 * Decision Layer history — the overview.
 *
 * Built for scanning: one card per evaluation carrying the five things a
 * creator compares runs by (date, what it was, readiness, confidence, and the
 * recommendations it came with), with the full evaluation one click away.
 *
 * It pages backwards forever rather than covering a fixed window — see the
 * migration for why there is no retention cut-off.
 */

interface HistoryResponse {
  entries: DecisionLayerHistoryEntry[];
  nextCursor: string | null;
}

/**
 * A loaded page of results, stamped with the query that produced it. Loading is
 * then derived — "what I hold isn't what I asked for" — which also settles
 * out-of-order responses: a slow reply for an abandoned filter is stamped with
 * a key nothing is waiting on.
 */
interface LoadedPage extends HistoryResponse {
  key: string;
  error: string;
}

const scoreColor = (score: number | null) => {
  if (score === null) return "text-zinc-600";
  if (score >= 80) return "text-green-400";
  if (score >= 60) return "text-yellow-400";
  return "text-red-400";
};

const ScoreBlock = ({
  label,
  value,
  hint,
}: {
  label: string;
  value: number | null;
  hint?: string;
}) => (
  <div title={hint}>
    <p className="text-zinc-600 text-[10px] uppercase tracking-wider">{label}</p>
    <p className={`text-sm font-medium ${scoreColor(value)}`}>
      {value === null ? "—" : `${value}%`}
    </p>
  </div>
);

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
        if (active) {
          setPage({
            key: queryKey,
            entries: [],
            nextCursor: null,
            error: errorMessage(e),
          });
        }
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
      const data = await historyFetch<HistoryResponse>(
        `/api/decision-layer/history?${params}`,
      );

      setPage((previous) =>
        previous
          ? {
              ...previous,
              entries: [...previous.entries, ...data.entries],
              nextCursor: data.nextCursor,
            }
          : previous,
      );
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  };

  const toggleSelected = (id: string) => {
    setSelected((previous) => {
      if (previous.includes(id)) {
        return previous.filter((entryId) => entryId !== id);
      }
      // Two at a time: a third pick replaces the older of the pair rather than
      // silently doing nothing.
      return previous.length < 2 ? [...previous, id] : [previous[1], id];
    });
  };

  const remove = async (id: string) => {
    if (!window.confirm("Delete this evaluation from your history?")) return;
    setDeleting(id);
    setActionError("");

    try {
      await historyFetch(`/api/decision-layer/history/${id}`, {
        method: "DELETE",
      });
      setPage((previous) =>
        previous
          ? {
              ...previous,
              entries: previous.entries.filter((entry) => entry.id !== id),
            }
          : previous,
      );
      setSelected((previous) => previous.filter((entryId) => entryId !== id));
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setDeleting(null);
    }
  };

  return (
    <div className="min-h-screen bg-black text-white">
      <div className="max-w-5xl mx-auto px-4 md:px-6 py-8">
        <div className="mb-6">
          <Link
            href="/decision-layer"
            className="text-zinc-500 hover:text-white text-xs inline-flex items-center gap-1 mb-2"
          >
            <ArrowLeft className="w-3 h-3" /> Decision Layer
          </Link>
          <h1 className="text-xl font-extralight tracking-tight">
            Evaluation history
          </h1>
          <p className="text-zinc-600 text-xs mt-1">
            Every evaluation you have run, back to your first one.
          </p>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2 mb-6">
          {MEDIA_FILTERS.map((filter) => (
            <button
              key={filter.value}
              onClick={() => setMedia(filter.value)}
              className={`text-[10px] uppercase tracking-wider px-3 py-1.5 border ${
                media === filter.value
                  ? "border-red-500 text-red-400"
                  : "border-zinc-800 text-zinc-500 hover:text-zinc-300"
              }`}
            >
              {filter.label}
            </button>
          ))}
          <div className="flex items-center gap-2 border border-zinc-800 px-3 py-1.5 ml-auto">
            <MagnifyingGlass className="w-3 h-3 text-zinc-600" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by name"
              className="bg-transparent text-xs text-white placeholder:text-zinc-700 outline-hidden w-40"
            />
          </div>
        </div>

        {error && (
          <div className="border border-red-500/50 bg-red-950/10 text-red-300 text-xs p-4 mb-6">
            {error}
          </div>
        )}

        {loading ? (
          <div className="space-y-3">
            {[0, 1, 2].map((index) => (
              <div
                key={index}
                className="border border-zinc-900 h-28 animate-pulse bg-zinc-950"
              />
            ))}
          </div>
        ) : entries.length === 0 ? (
          <div className="border border-zinc-800 p-8 text-center">
            <p className="text-zinc-400 text-sm mb-1">
              {filtered
                ? "Nothing matches that filter."
                : "No evaluations saved yet."}
            </p>
            <p className="text-zinc-600 text-xs">
              {filtered
                ? "Try a different name or media type."
                : "Run an evaluation and it will be kept here for good."}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {entries.map((entry) => {
              const tone = decisionTone(entry.decision);
              const isSelected = selected.includes(entry.id);

              return (
                <div
                  key={entry.id}
                  className={`border p-4 transition-colors ${
                    isSelected
                      ? "border-red-500/60 bg-red-950/5"
                      : "border-zinc-800 hover:border-zinc-700"
                  }`}
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[10px] uppercase tracking-wider text-zinc-500 border border-zinc-800 px-2 py-0.5">
                          {entry.media_type}
                        </span>
                        {entry.decision && (
                          <span
                            className={`text-[10px] uppercase tracking-wider px-2 py-0.5 border ${tone.border} ${tone.text}`}
                          >
                            {DECISION_LABELS[entry.decision] ?? entry.decision}
                          </span>
                        )}
                        <span className="text-zinc-600 text-[10px]">
                          {formatEntryDate(entry.created_at)}
                        </span>
                      </div>

                      <Link
                        href={`/decision-layer/history/${entry.id}`}
                        className="block mt-2 text-sm text-white hover:text-red-400 truncate"
                      >
                        {entry.content_name}
                      </Link>

                      {entry.headline && (
                        <p className="text-zinc-500 text-xs mt-1 line-clamp-2">
                          {entry.headline}
                        </p>
                      )}
                    </div>

                    <div className="flex items-start gap-4 shrink-0">
                      <ScoreBlock label="Readiness" value={entry.readiness_score} />
                      <ScoreBlock
                        label="Confidence"
                        value={entry.confidence}
                        hint="How sure the model was about this call"
                      />
                    </div>
                  </div>

                  {entry.key_recommendations.length > 0 && (
                    <div className="mt-3 border-t border-zinc-900 pt-3 space-y-1">
                      {entry.key_recommendations.map((recommendation, index) => (
                        <p
                          key={index}
                          className="text-zinc-500 text-xs leading-relaxed"
                        >
                          → {recommendation}
                        </p>
                      ))}
                    </div>
                  )}

                  <div className="mt-3 flex items-center gap-3">
                    <Link
                      href={`/decision-layer/history/${entry.id}`}
                      className="text-[10px] uppercase tracking-wider text-zinc-400 hover:text-white border border-zinc-800 px-3 py-1"
                    >
                      Open
                    </Link>
                    <button
                      onClick={() => toggleSelected(entry.id)}
                      className={`text-[10px] uppercase tracking-wider px-3 py-1 border ${
                        isSelected
                          ? "border-red-500 text-red-400"
                          : "border-zinc-800 text-zinc-500 hover:text-zinc-300"
                      }`}
                    >
                      {isSelected ? "Selected" : "Compare"}
                    </button>
                    <button
                      onClick={() => remove(entry.id)}
                      disabled={deleting === entry.id}
                      className="text-[10px] uppercase tracking-wider text-zinc-600 hover:text-red-400 ml-auto inline-flex items-center gap-1 disabled:opacity-50"
                    >
                      <Trash className="w-3 h-3" />
                      {deleting === entry.id ? "Deleting" : "Delete"}
                    </button>
                  </div>
                </div>
              );
            })}

            {cursor && (
              <button
                onClick={loadMore}
                disabled={loadingMore}
                className="w-full border border-zinc-800 text-zinc-400 hover:text-white text-[10px] uppercase tracking-wider py-3 disabled:opacity-50"
              >
                {loadingMore ? "Loading" : "Load older evaluations"}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Compare tray — only useful once two entries are picked. */}
      {selected.length > 0 && (
        <div className="sticky bottom-0 border-t border-zinc-800 bg-black/95 backdrop-blur-xs">
          <div className="max-w-5xl mx-auto px-4 md:px-6 py-3 flex items-center gap-3">
            <p className="text-zinc-500 text-xs">
              {selected.length === 1
                ? "Pick one more evaluation to compare."
                : "Two evaluations selected."}
            </p>
            <button
              onClick={() => setSelected([])}
              className="text-[10px] uppercase tracking-wider text-zinc-600 hover:text-zinc-300 ml-auto"
            >
              Clear
            </button>
            <button
              disabled={selected.length !== 2}
              onClick={() =>
                router.push(
                  `/decision-layer/history/compare?a=${selected[0]}&b=${selected[1]}`,
                )
              }
              className="text-[10px] uppercase tracking-wider border border-red-500 text-red-400 px-4 py-2 disabled:border-zinc-800 disabled:text-zinc-700 inline-flex items-center gap-2"
            >
              <ArrowsLeftRight className="w-3 h-3" />
              Compare
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
