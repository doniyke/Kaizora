"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, ArrowsLeftRight } from "phosphor-react";
import type {
  DecisionLayerHistoryDetail,
  DecisionLayerHistoryEntry,
} from "@/lib/decisionLayerHistory";
import {
  DECISION_LABELS,
  errorMessage,
  formatEntryDate,
  historyFetch,
} from "@/app/components/decision-layer/historyClient";
import SavedEvaluationView, {
  decisionTone,
} from "@/app/components/decision-layer/SavedEvaluationView";

/**
 * One saved evaluation, opened in full.
 *
 * The header carries the overview numbers the list showed, so the creator can
 * see they opened the right entry, and the body is the stored evaluation
 * rendered the way it was on the day it ran.
 */
export default function DecisionLayerHistoryEntryPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id;

  // Stamped with the id it was loaded for, so "still loading" is derived from
  // holding the wrong entry rather than tracked as its own flag.
  const [loaded, setLoaded] = useState<{
    id: string;
    entry: DecisionLayerHistoryDetail | null;
    previous: DecisionLayerHistoryEntry | null;
    error: string;
  } | null>(null);

  useEffect(() => {
    if (!id) return;

    let active = true;

    historyFetch<{ entry: DecisionLayerHistoryDetail }>(
      `/api/decision-layer/history/${id}`,
    )
      .then(async ({ entry }) => {
        // The run before this one on the same piece of work is the comparison
        // a creator almost always wants, so it is offered without them having
        // to go back and pick two cards.
        const query = new URLSearchParams({
          q: entry.content_name,
          media: entry.media_type,
          before: entry.created_at,
          limit: "1",
        });

        let previous: DecisionLayerHistoryEntry | null = null;
        try {
          const { entries } = await historyFetch<{
            entries: DecisionLayerHistoryEntry[];
          }>(`/api/decision-layer/history?${query}`);
          previous = entries[0] ?? null;
        } catch {
          // A missing "compare with the previous run" link is not worth
          // surfacing as an error over the evaluation itself.
        }

        if (active) setLoaded({ id, entry, previous, error: "" });
      })
      .catch((e) => {
        if (active) {
          setLoaded({ id, entry: null, previous: null, error: errorMessage(e) });
        }
      });

    return () => {
      active = false;
    };
  }, [id]);

  const loading = !id || loaded?.id !== id;
  const entry = loading ? null : loaded.entry;
  const previous = loading ? null : loaded.previous;
  const error = loading ? "" : loaded.error;
  const tone = decisionTone(entry?.decision);

  return (
    <div className="min-h-screen bg-black text-white">
      <div className="max-w-3xl mx-auto px-4 md:px-6 py-8">
        <Link
          href="/decision-layer/history"
          className="text-zinc-500 hover:text-white text-xs inline-flex items-center gap-1 mb-4"
        >
          <ArrowLeft className="w-3 h-3" /> All evaluations
        </Link>

        {error && (
          <div className="border border-red-500/50 bg-red-950/10 text-red-300 text-xs p-4">
            {error}
          </div>
        )}

        {loading && (
          <div className="space-y-3">
            {[0, 1, 2].map((index) => (
              <div
                key={index}
                className="border border-zinc-900 h-32 animate-pulse bg-zinc-950"
              />
            ))}
          </div>
        )}

        {entry && !loading && (
          <>
            <div className="border border-zinc-800 p-5 mb-4">
              <div className="flex items-center gap-2 flex-wrap mb-2">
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

              <h1 className="text-lg font-extralight tracking-tight">
                {entry.content_name}
              </h1>

              {entry.file_names.length > 0 && (
                <p className="text-zinc-600 text-[10px] mt-1">
                  {entry.file_names.join(" · ")}
                </p>
              )}

              <div className="flex items-center gap-6 mt-4">
                <div>
                  <p className="text-zinc-600 text-[10px] uppercase tracking-wider">
                    Readiness
                  </p>
                  <p className="text-white text-sm">
                    {entry.readiness_score === null
                      ? "—"
                      : `${entry.readiness_score}%`}
                  </p>
                </div>
                <div>
                  <p className="text-zinc-600 text-[10px] uppercase tracking-wider">
                    Confidence
                  </p>
                  <p className="text-white text-sm">
                    {entry.confidence === null ? "—" : `${entry.confidence}%`}
                  </p>
                </div>
                <div>
                  <p className="text-zinc-600 text-[10px] uppercase tracking-wider">
                    Alignment
                  </p>
                  <p className="text-white text-sm">
                    {entry.alignment_score === null
                      ? "—"
                      : `${entry.alignment_score}%`}
                  </p>
                </div>
              </div>

              {previous && (
                <Link
                  href={`/decision-layer/history/compare?a=${previous.id}&b=${entry.id}`}
                  className="mt-4 inline-flex items-center gap-2 text-[10px] uppercase tracking-wider border border-zinc-800 text-zinc-400 hover:text-white px-3 py-1.5"
                >
                  <ArrowsLeftRight className="w-3 h-3" />
                  Compare with {formatEntryDate(previous.created_at)}
                </Link>
              )}
            </div>

            <SavedEvaluationView evaluation={entry.evaluation} />
          </>
        )}
      </div>
    </div>
  );
}
