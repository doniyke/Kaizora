"use client";

// Shared pieces for campaign pages (brand and creator), in the agency
// library's visual language.

import { useEffect, useState, type ReactNode } from "react";
import type { CampaignBrief } from "@/lib/campaigns/brief";
import { loadStripe } from "@stripe/stripe-js";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { Loader2, X } from "lucide-react";
import { agencyFetch } from "@/lib/agency/client";
import {
  formatUsd,
  NICHES,
  PLATFORMS,
  STAGES,
  type CampaignStage,
  type Platform,
} from "@/lib/campaigns/catalog";
import { panelClass, primaryButtonClass, relativeTime } from "@/app/agency/ui";

export {
  dangerButtonClass,
  EmptyState,
  inputClass,
  Notice,
  Panel,
  panelClass,
  primaryButtonClass,
  relativeTime,
  secondaryButtonClass,
  StatTile,
} from "@/app/agency/ui";

export const money = formatUsd;

const stripePromise = loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY!);

/**
 * GET a campaign API path, again on `refresh()`, and every `pollMs` while the
 * caller says something is still working (an agent, a check, a post).
 */
export function useLiveData<T>(path: string, pollMs: (data: T | null) => number | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    agencyFetch<T>(path)
      .then((next) => {
        if (cancelled) return;
        setData(next);
        setError(null);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [path, version]);

  const interval = pollMs(data);
  useEffect(() => {
    if (!interval) return;
    const timer = setInterval(() => setVersion((v) => v + 1), interval);
    return () => clearInterval(timer);
  }, [interval]);

  return { data, error, refresh: () => setVersion((v) => v + 1) };
}

export function StageTracker({ stage, cancelled }: { stage: CampaignStage | null; cancelled?: boolean }) {
  const current = STAGES.findIndex((item) => item.key === stage);
  return (
    <ol className="flex flex-wrap items-center gap-2 text-xs" aria-label="Campaign progress">
      {STAGES.map((item, index) => {
        const done = !cancelled && current > index;
        const active = !cancelled && current === index;
        return (
          <li key={item.key} className="flex items-center gap-2">
            <span
              className={`flex h-6 items-center gap-1.5 rounded-full border px-2.5 ${
                active
                  ? "border-red-500/60 bg-red-500/15 text-white"
                  : done
                    ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-200"
                    : "border-white/10 text-gray-500"
              }`}
              aria-current={active ? "step" : undefined}
            >
              <span aria-hidden>{done ? "✓" : index + 1}</span>
              {item.label}
            </span>
            {index < STAGES.length - 1 && <span className="h-px w-3 bg-white/15" aria-hidden />}
          </li>
        );
      })}
    </ol>
  );
}

export function Pill({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "good" | "warn" | "bad" | "info" }) {
  const styles = {
    neutral: "border-white/15 text-gray-300",
    good: "border-emerald-400/40 text-emerald-200",
    warn: "border-amber-400/40 text-amber-200",
    bad: "border-red-500/40 text-red-200",
    info: "border-sky-400/40 text-sky-200",
  }[tone];
  return <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] ${styles}`}>{children}</span>;
}

export interface CreatorCardData {
  id: string;
  display_name: string;
  avatar_url: string | null;
  kind: "individual" | "studio";
  headline: string | null;
  niches: string[];
  platforms: string[];
  location: string | null;
  languages: string[];
  turnaround_days: number;
  completed_campaigns: number;
  on_time_rate: number | null;
  social_handles: Record<string, string>;
  portfolio: Array<{ id: string; title: string; content_type: string; image_url: string | null }>;
}

export function Avatar({ name, url, size = 40 }: { name: string; url: string | null; size?: number }) {
  if (url) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt="" width={size} height={size} className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} />;
  }
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-full bg-red-500/20 text-sm font-medium text-red-100"
      style={{ width: size, height: size }}
      aria-hidden
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** The card a brand sees for a creator: who they are, what they make, a few pieces of work. */
export function CreatorCard({ card, children }: { card: CreatorCardData; children?: ReactNode }) {
  return (
    <div className={`${panelClass} flex h-full flex-col p-4`}>
      <div className="flex items-start gap-3">
        <Avatar name={card.display_name} url={card.avatar_url} size={44} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-white">
            {card.display_name}
            {card.kind === "studio" && <span className="ml-2 text-[11px] text-gray-400">Studio</span>}
          </p>
          {card.headline && <p className="mt-0.5 line-clamp-2 text-xs text-gray-400">{card.headline}</p>}
          <p className="mt-1 text-[11px] text-gray-500">
            {[
              card.location,
              card.completed_campaigns > 0
                ? `${card.completed_campaigns} campaign${card.completed_campaigns === 1 ? "" : "s"}${
                    card.on_time_rate != null ? ` · ${Math.round(card.on_time_rate * 100)}% on time` : ""
                  }`
                : "New to KAIZORA campaigns",
              `${card.turnaround_days}-day turnaround`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
      </div>

      {(card.niches.length > 0 || card.platforms.length > 0) && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {card.platforms.map((platform) => (
            <Pill key={platform} tone="info">
              {PLATFORMS[platform as Platform]?.label ?? platform}
              {card.social_handles[platform] ? ` ${card.social_handles[platform]}` : ""}
            </Pill>
          ))}
          {card.niches.map((niche) => (
            <Pill key={niche}>{NICHES[niche] ?? niche}</Pill>
          ))}
        </div>
      )}

      {card.portfolio.length > 0 && (
        <div className="mt-3 grid grid-cols-3 gap-1.5">
          {card.portfolio.slice(0, 3).map((item) => (
            <div key={item.id} className="aspect-square overflow-hidden rounded-lg border border-white/10 bg-white/[0.04]" title={item.title}>
              {item.image_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={item.image_url} alt={item.title} className="h-full w-full object-cover" loading="lazy" />
              ) : (
                <span className="flex h-full items-center justify-center text-[10px] text-gray-500">{item.content_type}</span>
              )}
            </div>
          ))}
        </div>
      )}

      {children && <div className="mt-auto pt-4">{children}</div>}
    </div>
  );
}

export interface CheckItem {
  issue: string;
  blocking: boolean;
  detail: string;
}

export function CheckList({ checks, empty = "Fits the format." }: { checks: CheckItem[]; empty?: string }) {
  if (checks.length === 0) {
    return <p className="text-xs text-emerald-300"><span aria-hidden>✓ </span>{empty}</p>;
  }
  return (
    <ul className="space-y-1">
      {checks.map((check, index) => (
        <li key={`${check.issue}-${index}`} className={`text-xs ${check.blocking ? "text-amber-200" : "text-gray-300"}`}>
          <span aria-hidden>{check.blocking ? "! " : "· "}</span>
          {check.detail}
        </li>
      ))}
    </ul>
  );
}

/** A watermarked preview (or the creator's own file): photo, video or audio. */
export function MediaPreview({
  url,
  thumbnailUrl,
  mimeType,
  title,
}: {
  url: string | null;
  thumbnailUrl: string | null;
  mimeType: string | null;
  title: string;
}) {
  if (!url) {
    return (
      <div className="flex aspect-video items-center justify-center rounded-xl border border-dashed border-white/10 text-xs text-gray-500">
        No preview
      </div>
    );
  }
  if (mimeType?.startsWith("audio/")) {
    return <audio controls src={url} className="w-full" aria-label={title} />;
  }
  if (mimeType?.startsWith("video/") || url.includes(".preview.mp4")) {
    return (
      <video
        controls
        playsInline
        preload="metadata"
        poster={thumbnailUrl ?? undefined}
        src={url}
        className="max-h-[480px] w-full rounded-xl bg-black object-contain"
        aria-label={title}
      />
    );
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt={title} className="max-h-[480px] w-full rounded-xl bg-black object-contain" />;
}

export interface FeedEvent {
  id: number;
  actor: string;
  actor_label: string | null;
  kind: string;
  message: string;
  created_at: string;
}

export function ActivityFeed({ events, viewer }: { events: FeedEvent[]; viewer: "brand" | "creator" }) {
  if (events.length === 0) return <p className="text-xs text-gray-500">Nothing yet.</p>;
  return (
    <ol className="space-y-3">
      {events.map((event) => {
        const who =
          event.actor === "agent"
            ? event.actor_label ?? "Agent"
            : event.actor === viewer
              ? "You"
              : event.actor === "brand"
                ? "Brand"
                : event.actor === "creator"
                  ? event.actor_label ?? "Creator"
                  : "KAIZORA";
        return (
          <li key={event.id} className="text-xs">
            <p className="text-gray-300">
              <span className={event.actor === "agent" ? "text-red-300" : "text-white"}>{who}</span>
              <span className="text-gray-600"> · {relativeTime(event.created_at)}</span>
            </p>
            <p className="mt-0.5 whitespace-pre-line text-gray-400">{event.message}</p>
          </li>
        );
      })}
    </ol>
  );
}

export interface TranscriptLine {
  from: string;
  text: string;
  amount_cents?: number | null;
  at: string;
}

const SPEAKER: Record<string, string> = {
  brand_agent: "Brand's agent",
  creator_agent: "Creator's agent",
  brand: "Brand",
  creator: "Creator",
  system: "KAIZORA",
};

/** How the two agents agreed the price, as both sides can read it. */
export function Transcript({ lines, viewer }: { lines: TranscriptLine[]; viewer: "brand" | "creator" }) {
  if (lines.length === 0) return null;
  const mine = viewer === "brand" ? ["brand_agent", "brand"] : ["creator_agent", "creator"];
  return (
    <ol className="space-y-2">
      {lines.map((line, index) => {
        const own = mine.includes(line.from);
        return (
          <li key={index} className={`flex ${own ? "justify-end" : "justify-start"}`}>
            <div
              className={`max-w-[85%] rounded-2xl border px-3 py-2 text-xs ${
                own ? "border-red-500/30 bg-red-500/10 text-red-50" : "border-white/10 bg-white/[0.04] text-gray-200"
              }`}
            >
              <p className="mb-0.5 text-[10px] uppercase tracking-wide text-gray-500">
                {own && line.from.endsWith("_agent") ? "Your agent" : SPEAKER[line.from] ?? line.from}
              </p>
              {line.text}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** Stripe checkout in a dialog. Calls onPaid once Stripe confirms; the server double-checks. */
export function PayDialog({
  clientSecret,
  title,
  amountCents,
  onPaid,
  onClose,
}: {
  clientSecret: string;
  title: string;
  amountCents: number;
  onPaid: () => Promise<void> | void;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={title}>
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#0b0f18] p-5">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-sm font-medium text-white">{title}</h2>
          <button onClick={onClose} className="text-gray-500 hover:text-white" aria-label="Close checkout">
            <X className="h-4 w-4" />
          </button>
        </div>
        <Elements stripe={stripePromise} options={{ clientSecret, appearance: { theme: "night" } }}>
          <PayForm amountCents={amountCents} onPaid={onPaid} />
        </Elements>
        <p className="mt-3 text-[11px] text-gray-500">
          KAIZORA holds the payment. The creator is paid when you approve the final cut; if they withdraw before
          delivering, you get it all back.
        </p>
      </div>
    </div>
  );
}

function PayForm({ amountCents, onPaid }: { amountCents: number; onPaid: () => Promise<void> | void }) {
  const stripe = useStripe();
  const elements = useElements();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!stripe || !elements) return;
    setBusy(true);
    setError(null);
    const { error: stripeError } = await stripe.confirmPayment({ elements, redirect: "if_required" });
    if (stripeError) {
      setError(stripeError.message || "The payment didn't go through.");
      setBusy(false);
      return;
    }
    await onPaid();
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
        <PaymentElement />
      </div>
      {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 p-2.5 text-xs text-red-200">{error}</p>}
      <button type="submit" disabled={busy || !stripe} className={`${primaryButtonClass} w-full`}>
        {busy ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" /> Processing…
          </>
        ) : (
          `Pay ${formatUsd(amountCents)}`
        )}
      </button>
    </form>
  );
}

// ── Brief ─────────────────────────────────────────────────────────────────

export const BRIEF_LIST_FIELDS: Array<{ key: "key_messages" | "mandatories" | "dos" | "donts" | "hook_ideas"; label: string }> = [
  { key: "key_messages", label: "Key messages" },
  { key: "mandatories", label: "Must include" },
  { key: "dos", label: "Do" },
  { key: "donts", label: "Don't" },
  { key: "hook_ideas", label: "Hook ideas" },
];


export function BriefReadOnly({ brief }: { brief: CampaignBrief }) {
  return (
    <div className="space-y-4 text-sm">
      <div>
        <p className="text-base text-white">{brief.title}</p>
        <p className="mt-1 whitespace-pre-line text-gray-300">{brief.summary}</p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {brief.objective && <Block label="Objective">{brief.objective}</Block>}
        {brief.audience && <Block label="Audience">{brief.audience}</Block>}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {BRIEF_LIST_FIELDS.map((field) =>
          brief[field.key].length > 0 ? (
            <Block key={field.key} label={field.label}>
              <ul className="list-disc space-y-0.5 pl-4">
                {brief[field.key].map((item, index) => (
                  <li key={index}>{item}</li>
                ))}
              </ul>
            </Block>
          ) : null,
        )}
      </div>
      <Block label="Deliverables">
        <ul className="space-y-1.5">
          {brief.deliverables.map((piece) => (
            <li key={piece.title}>
              <span className="text-white">{piece.title}</span>
              {piece.notes && <span className="text-gray-400"> — {piece.notes}</span>}
            </li>
          ))}
        </ul>
      </Block>
      <div className="grid gap-2 text-xs text-gray-400 md:grid-cols-3">
        <p><span className="text-gray-300">Timeline: </span>{brief.timeline}</p>
        <p><span className="text-gray-300">Rights: </span>{brief.usage}</p>
        <p><span className="text-gray-300">Disclosure: </span>{brief.disclosure}</p>
      </div>
    </div>
  );
}

function Block({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <p className="text-xs uppercase tracking-wide text-gray-500">{label}</p>
      <div className="mt-1 text-gray-300">{children}</div>
    </div>
  );
}
