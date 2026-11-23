"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft } from "phosphor-react";
import type {
  EvaluationComparison,
  ScoreDelta,
} from "@/lib/decisionLayerCompare";
import type { DecisionLayerHistoryDetail } from "@/lib/decisionLayerHistory";
import {
  DECISION_LABELS,
  errorMessage,
  formatEntryDate,
  historyFetch,
} from "@/app/components/decision-layer/historyClient";
import SavedEvaluationView from "@/app/components/decision-layer/SavedEvaluationView";

/**
 * Two evaluations, side by side.
 *
 * The page answers one question first — did this get better, and did the
 * recommendations get acted on — and only then offers the two full evaluations
 * underneath. The server computes the deltas so the numbers here always agree
 * with anything else built on the comparison.
 */

const deltaTone = (delta: number | null) => {
  if (delta === null || delta === 0) return "text-zinc-500";
  return delta > 0 ? "text-green-400" : "text-red-400";
};

const formatDelta = (delta: number | null) => {
  if (delta === null) return "—";
  if (delta === 0) return "no change";
  return delta > 0 ? `+${delta}` : `${delta}`;
};

const DeltaRow = ({ score }: { score: ScoreDelta }) => (
  <div className="flex items-center justify-between border-b border-zinc-900 py-2 last:border-b-0">
    <p className="text-zinc-400 text-xs">{score.label}</p>
    <div className="flex items-center gap-3">
      <span className="text-zinc-600 text-xs tabular-nums">
        {score.before === null ? "—" : `${score.before}%`}
      </span>
      <span className="text-zinc-700 text-xs">→</span>
      <span className="text-white text-xs tabular-nums">
        {score.after === null ? "—" : `${score.after}%`}
      </span>
      <span
        className={`text-[11px] uppercase tracking-wider w-20 text-right ${deltaTone(
          score.delta,
        )}`}
      >
        {formatDelta(score.delta)}
      </span>
    </div>
  </div>
);

const EntryColumn = ({
  entry,
  role,
}: {
  entry: DecisionLayerHistoryDetail;
  role: string;
}) => (
  <div className="border border-zinc-800 p-4 rounded-2xl bg-[#121214]">
    <p className="text-zinc-600 text-[11px] uppercase tracking-wider mb-1">
      {role}
    </p>
    <Link
      href={`/decision-layer/history/${entry.id}`}
      className="text-sm text-white hover:text-red-400 block truncate"
    >
      {entry.content_name}
    </Link>
    <p className="text-zinc-600 text-[11px] mt-1">
      {formatEntryDate(entry.created_at)} · {entry.media_type}
      {entry.decision && ` · ${DECISION_LABELS[entry.decision] ?? entry.decision}`}
    </p>
  </div>
);

const RecommendationGroup = ({
  title,
  tone,
  items,
  emptyNote,
}: {
  title: string;
  tone: string;
  items: string[];
  emptyNote: string;
}) => (
  <div>
    <p className={`text-xs mb-2 ${tone}`}>{title}</p>
    {items.length === 0 ? (
      <p className="text-zinc-700 text-xs">{emptyNote}</p>
    ) : (
      items.map((item, index) => (
        <p key={index} className="text-zinc-400 text-xs mb-1 leading-relaxed">
          · {item}
        </p>
      ))
    )}
  </div>
);

function CompareContent() {
  const searchParams = useSearchParams();
  const a = searchParams?.get("a");
  const b = searchParams?.get("b");

  const [showFull, setShowFull] = useState(false);
  // Stamped with the pair it describes, so switching pairs shows the loading
  // state instead of the previous comparison's numbers.
  const [loaded, setLoaded] = useState<{
    key: string;
    comparison: EvaluationComparison | null;
    error: string;
  } | null>(null);

  const pairKey = `${a ?? ""}|${b ?? ""}`;
  const missingIds = !a || !b;

  useEffect(() => {
    if (missingIds) return;

    let active = true;

    historyFetch<{ comparison: EvaluationComparison }>(
      `/api/decision-layer/history/compare?a=${a}&b=${b}`,
    )
      .then((data) => {
        if (active) {
          setLoaded({ key: pairKey, comparison: data.comparison, error: "" });
        }
      })
      .catch((e) => {
        if (active) {
          setLoaded({ key: pairKey, comparison: null, error: errorMessage(e) });
        }
      });

    return () => {
      active = false;
    };
  }, [a, b, pairKey, missingIds]);

  const ready = !missingIds && loaded?.key === pairKey ? loaded : null;
  const loading = !missingIds && !ready;
  const comparison = ready?.comparison ?? null;
  const error = missingIds
    ? "Pick two evaluations from your history to compare."
    : (ready?.error ?? "");

  return (
    <div className="min-h-screen text-white">
      <div className="max-w-4xl mx-auto px-4 md:px-6 py-8">
        <Link
          href="/decision-layer/history"
          className="text-zinc-500 hover:text-white text-xs inline-flex items-center gap-1 mb-4"
        >
          <ArrowLeft className="w-3 h-3" /> All evaluations
        </Link>

        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight mb-6 font-semibold">
          Comparing two evaluations
        </h1>

        {error && (
          <div className="border border-red-500/50 bg-red-950/10 text-red-300 text-xs p-4 rounded-2xl">
            {error}
          </div>
        )}

        {loading && (
          <div className="border border-zinc-900 h-64 animate-pulse bg-zinc-950 rounded-2xl" />
        )}

        {comparison && !loading && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <EntryColumn entry={comparison.earlier} role="Earlier" />
              <EntryColumn entry={comparison.later} role="Later" />
            </div>

            <p className="text-zinc-600 text-xs">
              {comparison.daysBetween === 0
                ? "Both run on the same day."
                : `${comparison.daysBetween} day${comparison.daysBetween === 1 ? "" : "s"} apart.`}
              {!comparison.sameContent &&
                " These are different pieces of work, so the deltas compare two separate evaluations rather than progress on one."}
            </p>

            {/* Headline movement */}
            <div className="border border-zinc-800 p-5 rounded-2xl bg-[#121214]">
              <p className="text-xs text-zinc-600 uppercase tracking-wider mb-3">
                Movement
              </p>
              {comparison.headline.map((score) => (
                <DeltaRow key={score.label} score={score} />
              ))}
            </div>

            {(comparison.decisionChange || comparison.pricing) && (
              <div className="border border-zinc-800 p-5 space-y-2 rounded-2xl bg-[#121214]">
                <p className="text-xs text-zinc-600 uppercase tracking-wider mb-1">
                  What changed
                </p>
                {comparison.decisionChange && (
                  <p className="text-zinc-400 text-xs">
                    Verdict:{" "}
                    {DECISION_LABELS[comparison.decisionChange.before ?? ""] ??
                      comparison.decisionChange.before ??
                      "—"}{" "}
                    →{" "}
                    <span className="text-white">
                      {DECISION_LABELS[comparison.decisionChange.after ?? ""] ??
                        comparison.decisionChange.after ??
                        "—"}
                    </span>
                  </p>
                )}
                {comparison.pricing && (
                  <p className="text-zinc-400 text-xs">
                    Pricing: {comparison.pricing.before ?? "—"} →{" "}
                    <span className="text-white">
                      {comparison.pricing.after ?? "—"}
                    </span>
                  </p>
                )}
              </div>
            )}

            {comparison.axes.length > 0 && (
              <div className="border border-zinc-800 p-5 rounded-2xl bg-[#121214]">
                <p className="text-xs text-zinc-600 uppercase tracking-wider mb-3">
                  Axis by axis
                </p>
                {comparison.axes.map((axis) => (
                  <DeltaRow key={axis.label} score={axis} />
                ))}
              </div>
            )}

            <div className="border border-zinc-800 p-5 space-y-4 rounded-2xl bg-[#121214]">
              <p className="text-xs text-zinc-600 uppercase tracking-wider">
                Recommendations
              </p>
              <RecommendationGroup
                title="No longer raised"
                tone="text-green-500"
                items={comparison.recommendations.resolved}
                emptyNote="Nothing from the earlier evaluation dropped off."
              />
              <RecommendationGroup
                title="Still raised"
                tone="text-yellow-500"
                items={comparison.recommendations.carriedOver}
                emptyNote="No recommendation carried over."
              />
              <RecommendationGroup
                title="New"
                tone="text-red-500"
                items={comparison.recommendations.added}
                emptyNote="Nothing new came up."
              />
              <p className="text-zinc-700 text-[11px] leading-relaxed">
                Matched on wording, so a recommendation rewritten from scratch
                can show up as one dropping off and a new one appearing.
              </p>
            </div>

            <button
              onClick={() => setShowFull((previous) => !previous)}
              className="w-full border border-zinc-800 text-zinc-400 hover:text-white text-[11px] uppercase tracking-wider py-3 rounded-xl"
            >
              {showFull ? "Hide full evaluations" : "Show both full evaluations"}
            </button>

            {showFull && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div>
                  <p className="text-zinc-600 text-[11px] uppercase tracking-wider mb-2">
                    {formatEntryDate(comparison.earlier.created_at)}
                  </p>
                  <SavedEvaluationView evaluation={comparison.earlier.evaluation} />
                </div>
                <div>
                  <p className="text-zinc-600 text-[11px] uppercase tracking-wider mb-2">
                    {formatEntryDate(comparison.later.created_at)}
                  </p>
                  <SavedEvaluationView evaluation={comparison.later.evaluation} />
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default function DecisionLayerComparePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen">
          <div className="max-w-4xl mx-auto px-4 md:px-6 py-8">
            <div className="border border-zinc-900 h-64 animate-pulse bg-zinc-950 rounded-2xl" />
          </div>
        </div>
      }
    >
      <CompareContent />
    </Suspense>
  );
}
