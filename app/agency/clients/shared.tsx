"use client";

// Shared pieces for the enterprise workspace's client pages.

import { textOn } from "@/lib/enterprise/clientRules";

export interface ClientCard {
  id: string;
  name: string;
  industry: string | null;
  website: string | null;
  logo_url: string | null;
  colors: string[];
  fonts: string[];
  files: number;
  scored: number;
  avg_score: number | null;
  ready: number;
  rights_flagged: number;
  projects: number;
  decisions: number;
  links: number;
  campaigns: number;
  active_campaigns: number;
  limited_keys: number;
  last_activity: string | null;
  created_at: string;
}

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[1][0] : name.trim().slice(0, 2);
  return letters.toUpperCase();
}

/** The client's logo, or its initials on its main brand color. */
export function ClientMark({ name, logoUrl, color, size = 44 }: { name: string; logoUrl: string | null; color?: string | null; size?: number }) {
  const style = { width: size, height: size };
  if (logoUrl) {
    return (
      <span className="flex shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/[0.08] bg-white" style={style}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a short-lived signed URL */}
        <img src={logoUrl} alt={`${name} logo`} className="h-full w-full object-contain p-1" />
      </span>
    );
  }
  const background = color ?? null;
  return (
    <span
      className={`flex shrink-0 items-center justify-center rounded-xl text-sm font-semibold ${background ? "" : "bg-white/[0.06] text-gray-300"}`}
      style={{ ...style, ...(background ? { background, color: textOn(background) } : {}), fontSize: Math.max(12, Math.round(size / 3.2)) }}
      aria-hidden
    >
      {initials(name)}
    </span>
  );
}

export function Swatches({ colors, size = "sm" }: { colors: readonly string[]; size?: "sm" | "md" }) {
  if (colors.length === 0) return null;
  const dot = size === "md" ? "h-6 w-6" : "h-3.5 w-3.5";
  return (
    <span className="inline-flex items-center gap-1" aria-label={`Brand colors: ${colors.join(", ")}`}>
      {colors.map((color) => (
        <span key={color} className={`${dot} rounded-full border border-white/15`} style={{ background: color }} title={color} />
      ))}
    </span>
  );
}

export function websiteHost(website: string | null): string | null {
  if (!website) return null;
  try {
    return new URL(website).host.replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** A small labeled count. */
export function Count({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="min-w-0">
      <p className="text-[12px] text-gray-400">{label}</p>
      <p className="text-[15px] font-semibold text-white">{value}</p>
    </div>
  );
}
