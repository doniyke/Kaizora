"use client";

// Shared pieces for the agency pages, in the creator dashboard's visual
// language: dark panels, red accents, light type.

import type { ReactNode } from "react";

// The landing page's cards and buttons (Davis 2026-11-21: "All the other pages and sub pages should match the look,
// feel, and energy of the updated landing page"; "dial back the crimson in these cards"): neutral dark cards, rose
// only for the main action. Campaigns, the agency library and the creator's briefs and jobs all use these.
export const panelClass =
  "rounded-2xl border border-white/[0.06] bg-[#121214]";
export const statCardClass =
  "rounded-2xl border border-white/[0.06] bg-[#121214] p-4 md:p-5";
export const inputClass =
  "w-full rounded-xl border border-white/10 bg-[#0d0d0f] px-3 py-2 text-sm text-white placeholder-gray-500 focus:border-white/30 focus:outline-none";
export const primaryButtonClass =
  "inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 text-[13px] font-semibold text-white transition-colors hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-50";
export const secondaryButtonClass =
  "inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-white/15 px-4 text-[13px] text-gray-200 transition-colors hover:border-white/30 hover:text-white disabled:cursor-not-allowed disabled:opacity-50";
export const dangerButtonClass =
  "inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-red-500/40 px-4 text-[13px] text-red-300 transition-colors hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-50";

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
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.06] px-4 py-4 md:px-6">
          <div>
            {title && <h2 className="text-[15px] font-semibold tracking-tight text-white md:text-base">{title}</h2>}
            {description && <p className="mt-1 text-[13px] text-gray-400 md:text-sm">{description}</p>}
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
      <p className="text-[12px] uppercase tracking-wider text-gray-400">{label}</p>
      <p className="mt-2 text-2xl font-semibold text-white md:text-3xl">{value}</p>
      {note && <p className="mt-1 text-xs text-gray-400">{note}</p>}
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
    <div className="rounded-2xl border border-dashed border-white/10 bg-[#121214]/60 px-6 py-10 text-center">
      <p className="text-[15px] font-medium text-gray-100">{title}</p>
      {children && <div className="mt-2 text-[13px] text-gray-400">{children}</div>}
    </div>
  );
}
