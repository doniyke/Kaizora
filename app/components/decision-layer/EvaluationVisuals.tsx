"use client";

import type {
  CoachingPhase,
  PricingTier,
  ReadinessAxis,
} from "@/lib/decisionLayerEvaluation";

// The three presentational pieces of an evaluation: the readiness radar, the
// coaching roadmap, and the pricing tiers.
//
// They live here rather than inside the Decision Layer page because the saved
// entries in history render the same evaluation payload, and a creator
// comparing a run from March against one from August needs to be looking at
// the same chart both times.

// ─── 6-Axis Radar Component ─────────────────────────────────────────────
/** `legend` lists each axis's score under the chart (off where the scores are listed beside it). */
export const ReadinessRadar = ({ scores, size = 240, legend = true }: { scores: ReadinessAxis[]; size?: number; legend?: boolean }) => {
  if (!scores || scores.length === 0) return null;
  const center = size / 2;
  const maxRadius = size / 3;
  const levels = 5;
  const angleStep = (2 * Math.PI) / scores.length;
  const getPoint = (index: number, value: number) => {
    const angle = angleStep * index - Math.PI / 2;
    const radius = (value / 100) * maxRadius;
    return {
      x: center + radius * Math.cos(angle),
      y: center + radius * Math.sin(angle),
    };
  };
  // Grid lines
  const gridLines = Array.from({ length: levels }, (_, i) => {
    const r = ((i + 1) / levels) * maxRadius;
    const points = scores.map((_, j) => {
      const angle = angleStep * j - Math.PI / 2;
      return `${center + r * Math.cos(angle)},${center + r * Math.sin(angle)}`;
    });
    return points.join(" ");
  });
  // Data polygon
  const dataPoints = scores.map((s, i) => {
    const pt = getPoint(i, s.score);
    return `${pt.x},${pt.y}`;
  });
  // Axis labels
  const labels = scores.map((s, i) => {
    const pt = getPoint(i, 116);
    return { ...s, x: pt.x, y: pt.y };
  });
  const scoreColor = (score: number) => {
    if (score >= 80) return "text-green-400";
    if (score >= 60) return "text-yellow-400";
    return "text-red-400";
  };
  return (
    <div className="flex flex-col items-center">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        {/* Grid */}
        {gridLines.map((points, i) => (
          <polygon
            key={i}
            points={points}
            fill="none"
            stroke="#27272a"
            strokeWidth="0.5"
          />
        ))}
        {/* Axis lines */}
        {scores.map((_, i) => {
          const pt = getPoint(i, 100);
          return (
            <line
              key={i}
              x1={center}
              y1={center}
              x2={pt.x}
              y2={pt.y}
              stroke="#27272a"
              strokeWidth="0.5"
            />
          );
        })}
        {/* Data area */}
        <polygon
          points={dataPoints.join(" ")}
          fill="rgba(239, 68, 68, 0.15)"
          stroke="#ef4444"
          strokeWidth="1.5"
        />
        {/* Data dots */}
        {scores.map((s, i) => {
          const pt = getPoint(i, s.score);
          return <circle key={i} cx={pt.x} cy={pt.y} r="3" fill="#ef4444" />;
        })}
        {/* Axis labels on SVG */}
        {labels.map((l, i) => (
          <text
            key={i}
            x={l.x}
            y={l.y}
            textAnchor="middle"
            dominantBaseline="middle"
            fill="#71717a"
            fontSize={Math.round(size / 30)}
          >
            {l.axis.length > 12 ? l.axis.slice(0, 11) + "…" : l.axis}
          </text>
        ))}
      </svg>
      {/* Labels below radar */}
      {legend && <div className="grid grid-cols-3 gap-2 mt-3 w-full">
        {scores.map((s, i) => (
          <div key={i} className="text-center">
            <p className="text-zinc-500 text-[10px] leading-tight">{s.axis}</p>
            <p className={`text-xs font-medium ${scoreColor(s.score)}`}>
              {s.score}%
            </p>
          </div>
        ))}
      </div>}
    </div>
  );
};
// ─── Coaching Roadmap Component ──────────────────────────────────────────
export const CoachingRoadmapDisplay = ({ roadmap }: { roadmap: CoachingPhase[] }) => {
  if (!roadmap || roadmap.length === 0) return null;
  const phaseColors = [
    "border-red-500",
    "border-yellow-500",
    "border-green-500",
  ];
  const phaseIcons = ["⚡", "📈", "🚀"];
  return (
    <div className="space-y-3">
      {roadmap.map((phase, i) => (
        <div
          key={i}
          className={`border-l-2 ${phaseColors[i] || "border-zinc-600"} pl-4`}
        >
          <div className="flex items-center gap-2 mb-2">
            <span className="text-sm">{phaseIcons[i]}</span>
            <p className="text-white text-xs font-medium">{phase.title}</p>
            <span className="text-zinc-600 text-[10px]">
              {phase.timeframe || phase.timeEstimate}
            </span>
          </div>
          <div className="space-y-1">
            {phase.actions.map((action, j) => (
              <div key={j} className="flex items-start gap-2">
                <span className="text-zinc-700 text-xs mt-0.5">→</span>
                <p className="text-zinc-400 text-xs leading-relaxed">
                  {action}
                </p>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
};
// ─── Tiered Pricing Component ────────────────────────────────────────────
export const PricingTiersDisplay = ({ tiers }: { tiers: PricingTier[] }) => {
  if (!tiers || tiers.length === 0) return null;
  const tierColors = [
    "border-zinc-700 bg-zinc-900/30",
    "border-yellow-500/30 bg-yellow-950/10",
    "border-green-500/30 bg-green-950/10",
  ];
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
      {tiers.map((tier, i) => (
        <div
          key={i}
          className={`border ${tierColors[i] || "border-zinc-700"} p-3`}
        >
          <p className="text-zinc-500 text-[10px] uppercase tracking-wider mb-1">
            {tier.tier}
          </p>
          <p className="text-white text-sm font-medium mb-1">{tier.range}</p>
          <p className="text-zinc-600 text-[10px] leading-relaxed">
            {tier.justification}
          </p>
          {tier.upgradeAction && (
            <p className="text-red-500/70 text-[10px] mt-2 leading-relaxed">
              ↑ {tier.upgradeAction}
            </p>
          )}
        </div>
      ))}
    </div>
  );
};
