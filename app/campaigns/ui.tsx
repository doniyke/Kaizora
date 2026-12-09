"use client";

// Shared pieces for campaign pages (brand and creator), in the agency
// library's visual language.

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import type { AssetMedia } from "@/lib/assetMedia";
import type { CampaignBrief } from "@/lib/campaigns/brief";
import { loadStripe } from "@stripe/stripe-js";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { Loader2, Play, X } from "lucide-react";
import { agencyFetch } from "@/lib/agency/client";
import {
  formatUsd,
  NICHES,
  PLATFORMS,
  STAGES,
  type CampaignStage,
  type Platform,
} from "@/lib/campaigns/catalog";
import { REVIEW_ASPECTS, type CreatorLevel } from "@/lib/campaigns/reputation";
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
                  ? "border-white/[0.08] bg-red-500/15 text-white"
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
  first_pass_rate?: number | null;
  rating_average?: number | null;
  rating_count?: number;
  hire_again_rate?: number | null;
  level?: CreatorLevel;
  level_label?: string;
  worked_with?: string[];
  social_handles: Record<string, string>;
  portfolio: Array<{ id: string; title: string; content_type: string; media: AssetMedia }>;
}

const percent = (rate: number) => `${Math.round(rate * 100)}%`;

/** Read-only stars, filled to the value (partial stars included). */
export function Stars({ value, size = 14 }: { value: number; size?: number }) {
  const width = `${Math.max(0, Math.min(5, value)) * 20}%`;
  return (
    <span className="relative inline-block whitespace-nowrap leading-none" style={{ fontSize: size }} role="img" aria-label={`${value.toFixed(1)} out of 5 stars`}>
      <span className="text-white/15" aria-hidden>★★★★★</span>
      <span className="absolute inset-y-0 left-0 overflow-hidden text-amber-300" style={{ width }} aria-hidden>★★★★★</span>
    </span>
  );
}

/** Five buttons to give 1-5 stars. */
export function StarInput({ label, value, onChange, hint }: { label: string; value: number; onChange: (value: number) => void; hint?: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-sm">
        <span className="text-gray-200">{label}</span>
        {hint && <span className="block text-[11px] text-gray-500">{hint}</span>}
      </span>
      <span className="flex gap-0.5" role="radiogroup" aria-label={label}>
        {[1, 2, 3, 4, 5].map((star) => (
          <button
            key={star}
            type="button"
            role="radio"
            aria-checked={value === star}
            aria-label={`${star} star${star === 1 ? "" : "s"}`}
            onClick={() => onChange(star)}
            className={`rounded px-0.5 text-2xl leading-none transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400 ${
              star <= value ? "text-amber-300" : "text-white/20 hover:text-amber-200/60"
            }`}
          >
            ★
          </button>
        ))}
      </span>
    </div>
  );
}

const LEVEL_TONE: Record<CreatorLevel, string> = {
  new: "border-white/15 text-gray-300",
  rising: "border-sky-400/40 text-sky-200",
  proven: "border-emerald-400/40 text-emerald-200",
  top_rated: "border-amber-300/50 bg-amber-300/10 text-amber-200",
};

export function LevelBadge({ level, label }: { level: CreatorLevel; label: string }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] ${LEVEL_TONE[level]}`}>
      {level === "top_rated" && <span aria-hidden>★</span>}
      {label}
    </span>
  );
}

/** Stars and review count, or "No reviews yet". */
export function RatingLine({ average, count }: { average: number | null | undefined; count: number | undefined }) {
  if (!count || average == null) return <span className="text-[11px] text-gray-500">No reviews yet</span>;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs">
      <Stars value={average} />
      <span className="text-white">{average.toFixed(1)}</span>
      <span className="text-gray-500">({count} review{count === 1 ? "" : "s"})</span>
    </span>
  );
}

export interface ReviewData {
  id: string;
  brand: string | null;
  overall: number;
  quality: number;
  communication: number;
  brief_fit: number;
  would_hire_again: boolean;
  comment: string | null;
  facts: {
    on_time?: boolean;
    deliverables?: number;
    approved_first_time?: number;
    change_rounds?: number;
    formats?: string[];
    niches?: string[];
  };
  creator_reply: string | null;
  creator_replied_at: string | null;
  created_at: string;
}

/** One brand review: stars per aspect, what KAIZORA measured on the job, and the creator's reply. */
export function ReviewCard({ review, creatorName, children }: { review: ReviewData; creatorName?: string; children?: ReactNode }) {
  const facts = review.facts ?? {};
  const measured = [
    facts.formats && facts.formats.length > 0 ? facts.formats.join(", ") : null,
    facts.on_time == null ? null : facts.on_time ? "Delivered on time" : "Delivered late",
    facts.deliverables
      ? `${facts.approved_first_time ?? 0} of ${facts.deliverables} approved first time`
      : null,
  ].filter(Boolean);
  return (
    <article className="rounded-xl border border-white/10 bg-[#121214] p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <Stars value={review.overall} size={16} />
            <span className="text-sm text-white">{review.overall}.0</span>
            {review.would_hire_again && <Pill tone="good">Would hire again</Pill>}
          </div>
          <p className="mt-1 text-xs text-gray-400">
            {review.brand ?? "A verified KAIZORA brand"} · {new Date(review.created_at).toLocaleDateString(undefined, { month: "short", year: "numeric" })}
          </p>
        </div>
        <span className="text-[11px] text-emerald-300/80" title="Written by the brand that hired and paid for this work">
          ✓ Verified hire
        </span>
      </div>
      {review.comment && <p className="mt-3 whitespace-pre-line text-sm text-gray-200">{review.comment}</p>}
      <dl className="mt-3 grid gap-x-4 gap-y-1 text-xs sm:grid-cols-3">
        {(Object.keys(REVIEW_ASPECTS) as Array<keyof typeof REVIEW_ASPECTS>).map((key) => (
          <div key={key} className="flex items-center justify-between gap-2 sm:block">
            <dt className="text-gray-500">{REVIEW_ASPECTS[key].label}</dt>
            <dd><Stars value={review[key]} size={12} /></dd>
          </div>
        ))}
      </dl>
      {measured.length > 0 && (
        <p className="mt-3 text-[11px] text-gray-500">
          <span className="text-gray-400">Measured by KAIZORA:</span> {measured.join(" · ")}
        </p>
      )}
      {review.creator_reply && (
        <div className="mt-3 border-l-2 border-white/[0.08] pl-3">
          <p className="text-[11px] text-gray-500">{creatorName ? `${creatorName} replied` : "The creator replied"}</p>
          <p className="mt-0.5 whitespace-pre-line text-xs text-gray-300">{review.creator_reply}</p>
        </div>
      )}
      {children}
    </article>
  );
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

/** The card a brand sees for a creator: who they are, their record, what they make, a few pieces of work. */
export function CreatorCard({ card, children, profileLink = true }: { card: CreatorCardData; children?: ReactNode; profileLink?: boolean }) {
  const record = [
    card.completed_campaigns > 0
      ? `${card.completed_campaigns} campaign${card.completed_campaigns === 1 ? "" : "s"} done`
      : "New to KAIZORA campaigns",
    card.on_time_rate != null ? `${percent(card.on_time_rate)} on time` : null,
    card.first_pass_rate != null ? `${percent(card.first_pass_rate)} approved first time` : null,
    card.hire_again_rate != null ? `${percent(card.hire_again_rate)} would hire again` : null,
  ].filter(Boolean);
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
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            {card.level && <LevelBadge level={card.level} label={card.level_label ?? card.level} />}
            <RatingLine average={card.rating_average} count={card.rating_count} />
          </div>
        </div>
      </div>

      <p className="mt-3 text-[11px] text-gray-400">{record.join(" · ")}</p>
      <p className="mt-0.5 text-[11px] text-gray-500">
        {[card.location, `${card.turnaround_days}-day turnaround`].filter(Boolean).join(" · ")}
      </p>
      {card.worked_with && card.worked_with.length > 0 && (
        <p className="mt-1 text-[11px] text-gray-500">
          Worked with <span className="text-gray-300">{card.worked_with.slice(0, 3).join(", ")}</span>
          {card.worked_with.length > 3 ? ` and ${card.worked_with.length - 3} more` : ""}
        </p>
      )}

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
            <div key={item.id} className="aspect-square overflow-hidden rounded-lg border border-white/10 bg-[#121214]" title={item.title}>
              <AssetTile media={item.media} title={item.title} label={item.content_type} />
            </div>
          ))}
        </div>
      )}

      {profileLink && (
        <Link href={`/campaigns/creators/${card.id}`} className="mt-3 text-xs text-gray-400 underline-offset-2 hover:text-white hover:underline">
          Profile, track record and reviews →
        </Link>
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
      <div className="flex aspect-video items-center justify-center rounded-xl border border-dashed border-white/10 text-xs text-gray-500 bg-[#121214]">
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

/** A small preview of an asset: a frame of a video, the image, or a label when there's nothing to show. */
export function AssetTile({ media, title, label }: { media: AssetMedia; title: string; label: string }) {
  if (media.kind === "video") {
    return (
      <span className="relative block h-full w-full bg-black">
        <video src={media.src} poster={media.poster ?? undefined} muted playsInline preload="metadata" tabIndex={-1} aria-label={title} className="h-full w-full object-cover" />
        <span className="absolute bottom-1 right-1 flex h-4 w-4 items-center justify-center rounded-full bg-black/70">
          <Play className="h-2 w-2 fill-white text-white" />
        </span>
      </span>
    );
  }
  if (media.kind === "image") {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={media.src} alt={title} className="h-full w-full object-cover" loading="lazy" />;
  }
  return <span className="flex h-full items-center justify-center p-1 text-center text-[11px] text-gray-500">{label}</span>;
}

export interface FeedEvent {
  id: number;
  actor: string;
  actor_label: string | null;
  kind: string;
  message: string;
  data?: Record<string, unknown> | null;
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
              <span className="text-gray-400"> · {relativeTime(event.created_at)}</span>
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
              <p className="mb-0.5 text-[11px] uppercase tracking-wide text-gray-500">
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
          KAIZORA holds the payment. The creator is paid for each piece when you approve it; if they withdraw before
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
      <div className="rounded-xl border border-white/10 bg-[#121214] p-3">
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
