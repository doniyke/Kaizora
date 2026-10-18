"use client";

// Shared pieces for the agency pages, in the creator dashboard's visual
// language: dark panels, red accents, light type.

import type { ReactNode } from "react";

export const panelClass =
  "rounded-[24px] border border-white/10 bg-white/[0.03] shadow-[0_10px_30px_rgba(0,0,0,0.16)]";
export const statCardClass =
  "rounded-[24px] border border-[#4c1523] bg-[linear-gradient(135deg,_rgba(36,12,20,0.96),_rgba(14,17,27,0.96))] p-4 md:p-5";
export const inputClass =
  "w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white placeholder-gray-600 focus:border-red-500 focus:outline-none";
export const primaryButtonClass =
  "inline-flex items-center justify-center gap-2 rounded-full bg-red-500 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-red-600 disabled:cursor-not-allowed disabled:opacity-50";
export const secondaryButtonClass =
  "inline-flex items-center justify-center gap-2 rounded-full border border-white/15 px-4 py-2 text-sm text-gray-200 transition-colors hover:border-white/30 hover:text-white disabled:cursor-not-allowed disabled:opacity-50";
export const dangerButtonClass =
  "inline-flex items-center justify-center gap-2 rounded-full border border-red-500/40 px-4 py-2 text-sm text-red-300 transition-colors hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-50";

export function Panel({
  title,
  description,
  actions,
  children,
  className = "",
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`${panelClass} ${className}`}>
      {(title || actions) && (
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/10 px-4 py-4 md:px-6">
          <div>
            {title && <h2 className="text-sm font-medium text-white md:text-base">{title}</h2>}
            {description && <p className="mt-1 text-xs text-gray-400 md:text-sm">{description}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className="p-4 md:p-6">{children}</div>
    </section>
  );
}

/** Stat tile: label, value, optional note. Proportional figures for the value. */
export function StatTile({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className={statCardClass}>
      <p className="text-xs text-gray-400">{label}</p>
      <p className="mt-2 text-2xl font-semibold text-white md:text-3xl">{value}</p>
      {note && <p className="mt-1 text-xs text-gray-500">{note}</p>}
    </div>
  );
}

export function compactNumber(value: number | null | undefined): string {
  const number = Number(value ?? 0);
  if (!Number.isFinite(number)) return "0";
  return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(number);
}

export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return "never";
  const seconds = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return new Date(iso).toLocaleDateString();
}

/** Score badge. The text carries the number; the ring only reinforces the band. */
export function ScoreBadge({ score }: { score: number | null | undefined }) {
  if (score == null) {
    return <span className="rounded-full border border-white/10 px-2 py-0.5 text-[11px] text-gray-500">Not scored</span>;
  }
  const band =
    score >= 80 ? "border-emerald-400/50 text-emerald-200" : score >= 60 ? "border-amber-400/50 text-amber-200" : "border-white/20 text-gray-300";
  return (
    <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${band}`} title="Decision Layer readiness score">
      {score}/100
    </span>
  );
}

const HEALTH_LABELS: Record<string, { label: string; className: string; icon: string }> = {
  ok: { label: "Healthy", className: "text-emerald-300", icon: "✓" },
  repaired: { label: "Repaired", className: "text-sky-300", icon: "↻" },
  flagged: { label: "Needs attention", className: "text-amber-300", icon: "!" },
  unchecked: { label: "Not audited yet", className: "text-gray-500", icon: "·" },
};

export function HealthBadge({ health }: { health: string }) {
  const meta = HEALTH_LABELS[health] ?? HEALTH_LABELS.unchecked;
  return (
    <span className={`inline-flex items-center gap-1 text-[11px] ${meta.className}`}>
      <span aria-hidden>{meta.icon}</span>
      {meta.label}
    </span>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "error" | "success"; children: ReactNode }) {
  const styles = {
    info: "border-white/10 bg-white/[0.04] text-gray-300",
    error: "border-red-500/40 bg-red-500/10 text-red-200",
    success: "border-emerald-500/40 bg-emerald-500/10 text-emerald-200",
  }[tone];
  return <div className={`rounded-xl border px-3 py-2 text-sm ${styles}`}>{children}</div>;
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-white/10 px-6 py-10 text-center">
      <p className="text-sm text-gray-200">{title}</p>
      {children && <div className="mt-2 text-xs text-gray-500">{children}</div>}
    </div>
  );
}
