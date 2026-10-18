"use client";

import { useMemo, useState } from "react";

// Validated pair (dataviz validator, dark surface #0e121a): categorical
// slots 1 and 2 — CVD ΔE 26.8, normal-vision ΔE 31.8, both >= 3:1.
const REPAIRED_COLOR = "#3987e5";
const FLAGGED_COLOR = "#d95926";

export interface DayCounts {
  day: string;
  repaired: number;
  flagged: number;
}

/** Every day in the window, zero-filled, oldest first. */
export function fillDays(rows: DayCounts[], days: number): DayCounts[] {
  const byDay = new Map(rows.map((row) => [row.day, row]));
  const out: DayCounts[] = [];
  const today = new Date();
  for (let i = days - 1; i >= 0; i -= 1) {
    const date = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - i));
    const key = date.toISOString().slice(0, 10);
    out.push(byDay.get(key) ?? { day: key, repaired: 0, flagged: 0 });
  }
  return out;
}

function niceMax(value: number): number {
  if (value <= 4) return 4;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 2.5, 5, 10]) {
    if (step * magnitude >= value) return step * magnitude;
  }
  return 10 * magnitude;
}

function shortDate(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
}

const PLOT_HEIGHT = 160;

/** Daily stacked columns: repaired (bottom) and flagged (top). */
export function AuditChart({ data }: { data: DayCounts[] }) {
  const [hovered, setHovered] = useState<number | null>(null);
  const max = useMemo(() => niceMax(Math.max(0, ...data.map((d) => d.repaired + d.flagged))), [data]);
  const totals = data.reduce(
    (sum, d) => ({ repaired: sum.repaired + d.repaired, flagged: sum.flagged + d.flagged }),
    { repaired: 0, flagged: 0 },
  );
  const active = hovered != null ? data[hovered] : null;

  return (
    <figure className="m-0">
      <figcaption className="mb-3 flex flex-wrap items-center gap-4 text-xs text-gray-300">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: REPAIRED_COLOR }} aria-hidden />
          <span aria-hidden>↻</span> Repaired automatically · {totals.repaired.toLocaleString()}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: FLAGGED_COLOR }} aria-hidden />
          <span aria-hidden>!</span> Flagged for a person · {totals.flagged.toLocaleString()}
        </span>
      </figcaption>

      <div className="relative flex gap-2">
        {/* Y axis: clean ticks, muted ink. */}
        <div className="flex flex-col justify-between text-right text-[10px] tabular-nums text-gray-500" style={{ height: PLOT_HEIGHT }}>
          <span>{max.toLocaleString()}</span>
          <span>{(max / 2).toLocaleString()}</span>
          <span>0</span>
        </div>

        <div className="relative flex-1">
          {/* Recessive hairline grid: top, middle, baseline. */}
          <div className="pointer-events-none absolute inset-x-0 top-0 border-t border-white/5" />
          <div className="pointer-events-none absolute inset-x-0 border-t border-white/5" style={{ top: PLOT_HEIGHT / 2 }} />
          <div className="pointer-events-none absolute inset-x-0 border-t border-white/15" style={{ top: PLOT_HEIGHT }} />

          <div className="relative flex items-end justify-between" style={{ height: PLOT_HEIGHT }}>
            {data.map((d, index) => {
              const repairedHeight = (d.repaired / max) * PLOT_HEIGHT;
              const flaggedHeight = (d.flagged / max) * PLOT_HEIGHT;
              const label = `${shortDate(d.day)}: ${d.repaired} repaired, ${d.flagged} flagged`;
              return (
                // The whole slot is the hit target, not just the painted bar.
                <div
                  key={d.day}
                  tabIndex={0}
                  role="img"
                  aria-label={label}
                  onMouseEnter={() => setHovered(index)}
                  onMouseLeave={() => setHovered(null)}
                  onFocus={() => setHovered(index)}
                  onBlur={() => setHovered(null)}
                  className="flex h-full flex-1 cursor-default flex-col items-center justify-end outline-none"
                >
                  <div
                    className={`flex w-full max-w-[24px] flex-col justify-end gap-[2px] transition-opacity ${
                      hovered != null && hovered !== index ? "opacity-60" : ""
                    }`}
                    style={{ width: "70%" }}
                  >
                    {d.flagged > 0 && (
                      <div
                        style={{ height: Math.max(flaggedHeight, 2), background: FLAGGED_COLOR }}
                        className="rounded-t-[4px]"
                      />
                    )}
                    {d.repaired > 0 && (
                      <div
                        style={{ height: Math.max(repairedHeight, 2), background: REPAIRED_COLOR }}
                        className={d.flagged > 0 ? "" : "rounded-t-[4px]"}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {active && hovered != null && (
            <div
              className="pointer-events-none absolute z-10 -translate-x-1/2 rounded-lg border border-white/10 bg-[#11151f] px-3 py-2 text-xs shadow-xl"
              style={{
                left: `${((hovered + 0.5) / data.length) * 100}%`,
                top: 0,
              }}
            >
              <p className="text-gray-400">{shortDate(active.day)}</p>
              <p className="mt-1 flex items-center gap-2">
                <span className="inline-block h-0.5 w-3" style={{ background: REPAIRED_COLOR }} aria-hidden />
                <span className="font-semibold text-white">{active.repaired}</span>
                <span className="text-gray-400">repaired</span>
              </p>
              <p className="flex items-center gap-2">
                <span className="inline-block h-0.5 w-3" style={{ background: FLAGGED_COLOR }} aria-hidden />
                <span className="font-semibold text-white">{active.flagged}</span>
                <span className="text-gray-400">flagged</span>
              </p>
            </div>
          )}

          {/* X axis: first, middle, last day. */}
          <div className="mt-2 flex justify-between text-[10px] text-gray-500">
            <span>{data[0] && shortDate(data[0].day)}</span>
            <span>{data[Math.floor(data.length / 2)] && shortDate(data[Math.floor(data.length / 2)].day)}</span>
            <span>{data[data.length - 1] && shortDate(data[data.length - 1].day)}</span>
          </div>
        </div>
      </div>

      <details className="mt-4 text-xs text-gray-400">
        <summary className="cursor-pointer">Show as a table</summary>
        <table className="mt-2 w-full text-left">
          <thead>
            <tr className="text-gray-500">
              <th className="py-1 font-normal">Day</th>
              <th className="py-1 text-right font-normal">Repaired</th>
              <th className="py-1 text-right font-normal">Flagged</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {[...data].reverse().map((d) => (
              <tr key={d.day} className="border-t border-white/5">
                <td className="py-1 text-gray-300">{shortDate(d.day)}</td>
                <td className="py-1 text-right text-gray-200">{d.repaired}</td>
                <td className="py-1 text-right text-gray-200">{d.flagged}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
