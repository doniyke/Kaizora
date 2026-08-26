"use client";

import type { Evaluation } from "@/lib/decisionLayerEvaluation";
import {
  CoachingRoadmapDisplay,
  PricingTiersDisplay,
  ReadinessRadar,
} from "@/app/components/decision-layer/EvaluationVisuals";

/**
 * A saved evaluation, rendered in full.
 *
 * The live Decision Layer page renders its evaluation inline in the chat, tied
 * to the conversation that produced it. History has no conversation to hang it
 * off, so this renders the stored payload on its own — same sections, same
 * order, same visual language, minus the parts that only make sense live
 * (retry buttons, credit prompts, the running status log).
 *
 * Every section guards on its own field: payloads written months apart carry
 * different sets of them, and an older entry must still open.
 */

const Section = ({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) => (
  <div className="border border-zinc-800 p-5">
    <p className="text-xs text-zinc-600 uppercase tracking-wider mb-3">
      {title}
    </p>
    {children}
  </div>
);

/** The "what I saw / read / heard" blocks all share this shape. */
const ObservationGrid = ({ observations }: { observations: Record<string, string | undefined> }) => (
  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
    {Object.entries(observations)
      .filter(([, value]) => Boolean(value))
      .map(([key, value]) => (
        <div key={key}>
          <p className="text-zinc-600 text-[10px] uppercase tracking-wider mb-1">
            {key.replace(/([A-Z])/g, " $1")}
          </p>
          <p className="text-zinc-400 text-xs leading-relaxed">{value}</p>
        </div>
      ))}
  </div>
);

export function decisionTone(decision: string | null | undefined) {
  if (decision === "yes") {
    return { border: "border-green-500", bg: "bg-green-950/10", text: "text-green-400" };
  }
  if (decision === "not-yet") {
    return { border: "border-yellow-500", bg: "bg-yellow-950/10", text: "text-yellow-400" };
  }
  return { border: "border-red-500", bg: "bg-red-950/10", text: "text-red-400" };
}

export default function SavedEvaluationView({
  evaluation,
}: {
  evaluation: Evaluation;
}) {
  const tone = decisionTone(evaluation.decision);
  const observations =
    evaluation.whatISaw ?? evaluation.whatIRead ?? evaluation.whatIHeard;
  const observationTitle = evaluation.whatISaw
    ? "What I saw"
    : evaluation.whatIRead
      ? "What I read"
      : "What I heard";

  return (
    <div className="space-y-4">
      {/* Verdict */}
      <div className={`border-l-4 p-5 ${tone.border} ${tone.bg}`}>
        <p className={`text-sm font-medium mb-2 ${tone.text}`}>
          {evaluation.title}
        </p>
        <p className="text-zinc-400 text-xs leading-relaxed">
          {evaluation.honestAssessment}
        </p>
        {evaluation.evidenceUsed && (
          <p className="text-zinc-600 text-[10px] mt-2 italic">
            {Array.isArray(evaluation.evidenceUsed)
              ? evaluation.evidenceUsed.join(" · ")
              : evaluation.evidenceUsed}
          </p>
        )}
      </div>

      {/* Readiness */}
      {evaluation.readinessScores?.length > 0 && (
        <Section title={`Readiness — ${evaluation.overallReadiness ?? "—"}%`}>
          <ReadinessRadar scores={evaluation.readinessScores} />
          {evaluation.alignmentVerdict && (
            <p className="text-zinc-500 text-xs mt-4 leading-relaxed">
              {evaluation.alignmentVerdict}
            </p>
          )}
          <div className="mt-4 space-y-2">
            {evaluation.readinessScores
              .filter((axis) => axis.note)
              .map((axis, idx) => (
                <div key={idx}>
                  <p className="text-zinc-500 text-[10px] uppercase tracking-wider">
                    {axis.axis} — {axis.score}%
                  </p>
                  <p className="text-zinc-400 text-xs leading-relaxed">
                    {axis.note}
                  </p>
                </div>
              ))}
          </div>
        </Section>
      )}

      {/* Alignment against what the creator said they wanted */}
      {evaluation.realAlignment && (
        <Section title={`Alignment — ${evaluation.realAlignment.score ?? "—"}%`}>
          <p className="text-zinc-400 text-xs leading-relaxed">
            {evaluation.realAlignment.gapSummary}
          </p>
          {evaluation.realAlignment.blindSpots?.length > 0 && (
            <div className="mt-3 space-y-1">
              {evaluation.realAlignment.blindSpots.map((spot, idx) => (
                <p key={idx} className="text-zinc-500 text-xs">
                  · {spot}
                </p>
              ))}
            </div>
          )}
        </Section>
      )}

      {evaluation.myRecommendation && (
        <Section title={`Recommendation — ${evaluation.myRecommendation.verdict}`}>
          <p className="text-zinc-400 text-xs leading-relaxed">
            {evaluation.myRecommendation.reasoning}
          </p>
        </Section>
      )}

      {evaluation.topPainPoint && (
        <Section title="Biggest blocker">
          <p className="text-zinc-400 text-xs leading-relaxed">
            {evaluation.topPainPoint}
          </p>
        </Section>
      )}

      {observations && (
        <Section title={observationTitle}>
          <ObservationGrid observations={observations} />
        </Section>
      )}

      {evaluation.whatYouToldMe && (
        <Section title="What you told me">
          <ObservationGrid observations={evaluation.whatYouToldMe} />
        </Section>
      )}

      {evaluation.contentCritique && (
        <Section title="Analysis">
          <div className="space-y-3">
            <div>
              <p className="text-green-500 text-xs mb-2">Strengths</p>
              {evaluation.contentCritique.strengths?.map((item, idx) => (
                <p key={idx} className="text-zinc-400 text-xs mb-1">
                  + {item}
                </p>
              ))}
            </div>
            <div>
              <p className="text-red-500 text-xs mb-2">Weaknesses</p>
              {evaluation.contentCritique.weaknesses?.map((item, idx) => (
                <p key={idx} className="text-zinc-600 text-xs mb-1">
                  - {item}
                </p>
              ))}
            </div>
            <div>
              <p className="text-yellow-500 text-xs mb-2">Improve</p>
              {evaluation.contentCritique.improvements?.map((item, idx) => (
                <p key={idx} className="text-zinc-400 text-xs mb-1">
                  → {item}
                </p>
              ))}
            </div>
          </div>
        </Section>
      )}

      {evaluation.exactEdits && evaluation.exactEdits.length > 0 && (
        <Section title="Exact edits">
          <div className="space-y-3">
            {evaluation.exactEdits.map((edit, idx) => (
              <div key={idx} className="flex items-start gap-3">
                <span className="text-red-500 text-xs font-medium mt-0.5">
                  {idx + 1}
                </span>
                <div>
                  <p className="text-white text-xs leading-relaxed">
                    {edit.edit}
                  </p>
                  {edit.why && (
                    <p className="text-zinc-600 text-[10px] mt-1 leading-relaxed">
                      {edit.why}
                    </p>
                  )}
                  {edit.effort && (
                    <span className="inline-block mt-1 text-[10px] text-zinc-500 border border-zinc-800 px-2 py-0.5">
                      {edit.effort}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Section>
      )}

      {evaluation.coachingRoadmap && evaluation.coachingRoadmap.length > 0 && (
        <Section title="Coaching roadmap">
          <CoachingRoadmapDisplay roadmap={evaluation.coachingRoadmap} />
        </Section>
      )}

      {evaluation.pricingGuidance && (
        <Section title="Pricing">
          {evaluation.pricingGuidance.tiers?.length > 0 && (
            <PricingTiersDisplay tiers={evaluation.pricingGuidance.tiers} />
          )}
          <div className="mt-3 space-y-1">
            {evaluation.pricingGuidance.currentRange && (
              <p className="text-zinc-400 text-xs">
                Now: {evaluation.pricingGuidance.currentRange}
                {evaluation.pricingGuidance.potentialRange &&
                  ` → potential ${evaluation.pricingGuidance.potentialRange}`}
              </p>
            )}
            {evaluation.pricingGuidance.rationale && (
              <p className="text-zinc-600 text-[10px] leading-relaxed">
                {evaluation.pricingGuidance.rationale}
              </p>
            )}
          </div>
          {evaluation.honestPricing && (
            <p className="text-zinc-500 text-xs mt-3 leading-relaxed">
              Honest range: {evaluation.honestPricing.currency}
              {evaluation.honestPricing.low}–{evaluation.honestPricing.currency}
              {evaluation.honestPricing.high} · {evaluation.honestPricing.reasoning}
            </p>
          )}
        </Section>
      )}

      {evaluation.whereToStart?.steps?.length > 0 && (
        <Section title={`Where to start — ${evaluation.whereToStart.priority}`}>
          {evaluation.whereToStart.steps.map((step, idx) => (
            <p key={idx} className="text-zinc-400 text-xs mb-1">
              {idx + 1}. {step}
            </p>
          ))}
        </Section>
      )}

      {evaluation.fastestPath && evaluation.fastestPath.length > 0 && (
        <Section title="Fastest path">
          {evaluation.fastestPath.map((step, idx) => (
            <div key={idx} className="flex items-baseline gap-2 mb-1">
              <p className="text-zinc-400 text-xs">→ {step.step}</p>
              <span className="text-zinc-600 text-[10px]">
                {step.timeEstimate}
              </span>
            </div>
          ))}
        </Section>
      )}

      {evaluation.nextSteps?.length > 0 && (
        <Section title="Next steps">
          {evaluation.nextSteps.map((step, idx) => (
            <p key={idx} className="text-zinc-400 text-xs mb-1">
              · {step}
            </p>
          ))}
        </Section>
      )}

      {evaluation.realTalk && (
        <Section title="Real talk">
          <p className="text-zinc-400 text-xs leading-relaxed italic">
            {evaluation.realTalk}
          </p>
        </Section>
      )}
    </div>
  );
}
