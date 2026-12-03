"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Check, Circle } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { agencyFetch, postJson } from "@/lib/agency/client";
import type { AssetMedia } from "@/lib/assetMedia";
import { formatUsd, NICHES, PLATFORMS, RATE_KEYS, type Platform, type RateKey } from "@/lib/campaigns/catalog";
import { feeFor } from "@/lib/campaigns/pricing";
import { getStripePayoutStatus, type StripePayoutStatus } from "@/lib/stripePayout";
import { CREATOR_LEVELS, LEVEL_ORDER } from "@/lib/campaigns/reputation";
import {
  AssetTile,
  CreatorCard,
  inputClass,
  LevelBadge,
  Notice,
  Panel,
  primaryButtonClass,
  RatingLine,
  secondaryButtonClass,
  type CreatorCardData,
} from "@/app/campaigns/ui";
import TryABrief from "./TryABrief";

interface Profile {
  open_to_briefs: boolean;
  kind: "individual" | "studio";
  headline: string | null;
  bio: string | null;
  niches: string[];
  platforms: string[];
  formats: string[];
  rates: Partial<Record<RateKey, number>>;
  minimum_cents: number;
  flexibility_percent: number;
  agent_can_accept: boolean;
  turnaround_days: number;
  languages: string[];
  location: string | null;
  portfolio_asset_ids: string[];
  social_handles: Record<string, string>;
}

interface PortfolioOption {
  id: string;
  title: string;
  content_type: string;
  media: AssetMedia;
}

const BLANK: Profile = {
  open_to_briefs: false,
  kind: "individual",
  headline: "",
  bio: "",
  niches: [],
  platforms: [],
  formats: ["video"],
  rates: {},
  minimum_cents: 0,
  flexibility_percent: 10,
  agent_can_accept: false,
  turnaround_days: 7,
  languages: [],
  location: "",
  portfolio_asset_ids: [],
  social_handles: {},
};

const FORMAT_LABELS: Record<string, string> = { video: "Video", image: "Photo", audio: "Audio" };

export default function CampaignProfilePage() {
  const router = useRouter();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [card, setCard] = useState<CreatorCardData | null>(null);
  const [options, setOptions] = useState<PortfolioOption[]>([]);
  const [rates, setRates] = useState<Record<string, string>>({});
  const [minimum, setMinimum] = useState("");
  const [languages, setLanguages] = useState("");
  const [payouts, setPayouts] = useState<StripePayoutStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feePercent, setFeePercent] = useState(0);

  useEffect(() => {
    agencyFetch<{ profile: Profile | null; card: CreatorCardData | null; fee_percent: number; portfolio_options: PortfolioOption[] }>("/api/creator/campaign-profile")
      .then((data) => {
        const loaded = { ...BLANK, ...(data.profile ?? {}) };
        setProfile(loaded);
        setCard(data.card);
        setOptions(data.portfolio_options);
        setFeePercent(data.fee_percent);
        setRates(Object.fromEntries(Object.entries(loaded.rates).map(([key, cents]) => [key, String((cents ?? 0) / 100)])));
        setMinimum(loaded.minimum_cents ? String(loaded.minimum_cents / 100) : "");
        setLanguages(loaded.languages.join(", "));
      })
      .catch((err: Error) => setError(err.message));
    getStripePayoutStatus().then(setPayouts).catch(() => setPayouts(null));
  }, []);

  // Closing the tab with changes on the page asks first.
  useEffect(() => {
    if (!dirty) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [dirty]);

  if (!profile) {
    return (
      <div className="p-4 md:p-6">{error ? <Notice tone="error">{error}</Notice> : <Skeleton className="h-96 w-full bg-white/10" />}</div>
    );
  }

  const changed = () => {
    setSaved(false);
    setDirty(true);
  };
  const update = (patch: Partial<Profile>) => {
    setProfile({ ...profile, ...patch });
    changed();
  };
  const rateCents = Object.fromEntries(
    Object.entries(rates)
      .filter(([, value]) => value.trim() !== "")
      .map(([key, value]) => [key, Math.round(Number(value) * 100)]),
  ) as Partial<Record<RateKey, number>>;
  const minimumCents = minimum.trim() ? Math.round(Number(minimum) * 100) : 0;
  const toggle = (list: string[], value: string, max: number) =>
    list.includes(value) ? list.filter((item) => item !== value) : list.length < max ? [...list, value] : list;

  /** True when it saved. */
  async function save(patch: Partial<Profile> = {}): Promise<boolean> {
    if (!profile) return false;
    setSaving(true);
    setError(null);
    try {
      const result = await postJson<{ profile: Profile; card: CreatorCardData }>(
        "/api/creator/campaign-profile",
        {
          ...profile,
          ...patch,
          rates: rateCents,
          minimum_cents: minimumCents,
          languages: languages.split(",").map((item) => item.trim()).filter(Boolean),
        },
        "PUT",
      );
      setProfile({ ...BLANK, ...result.profile });
      setCard(result.card);
      setSaved(true);
      setDirty(false);
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4 p-4 md:space-y-6 md:p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/creator/briefs" className="text-xs text-gray-400 hover:text-white">
            ← Briefs
          </Link>
          <h1 className="text-3xl md:text-4xl font-semibold tracking-tight mt-1">Campaign profile</h1>
          <p className="mt-1 max-w-2xl text-sm text-gray-400">
            Part of your existing account, not a new one. Brands see the card on the right when their matching agent
            shortlists you.
          </p>
        </div>
        <button className={primaryButtonClass} onClick={() => save()} disabled={saving}>
          {saving ? "Saving…" : "Save profile"}
        </button>
      </header>

      {error && <Notice tone="error">{error}</Notice>}
      {saved && profile.open_to_briefs && <Notice tone="success">Saved. Brands&apos; matching agents can now find you.</Notice>}
      {saved && !profile.open_to_briefs && (
        <Notice>
          Saved, but brands can&apos;t find you yet: you&apos;re not open to briefs.{" "}
          <button type="button" className="underline" disabled={saving} onClick={() => save({ open_to_briefs: true })}>
            Open to briefs now
          </button>
        </Notice>
      )}
      {payouts && payouts !== "completed" && (
        <Notice>
          You can be hired before you connect a payout account; what you earn waits until you do.{" "}
          <Link href="/creator/creatorSettings?tab=payouts" className="underline">
            Set up payouts
          </Link>
        </Notice>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px] md:gap-6">
        <div className="space-y-4 md:space-y-6">
          <Panel title="Briefs">
            <label className="flex cursor-pointer items-start gap-3 text-sm">
              <input type="checkbox" className="mt-1 h-4 w-4 accent-red-500" checked={profile.open_to_briefs} onChange={(e) => update({ open_to_briefs: e.target.checked })} />
              <span>
                <span className="text-white">Open to briefs</span>
                <span className="block text-xs text-gray-400">Brands&apos; matching agents can shortlist you. Needs at least one niche and one rate.</span>
              </span>
            </label>
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              <label className="text-sm">
                <span className="text-gray-300">You are</span>
                <select className={`${inputClass} mt-1`} value={profile.kind} onChange={(e) => update({ kind: e.target.value as Profile["kind"] })}>
                  <option value="individual">A creator</option>
                  <option value="studio">A studio or team</option>
                </select>
              </label>
              <label className="text-sm">
                <span className="text-gray-300">Usual turnaround</span>
                <select className={`${inputClass} mt-1`} value={profile.turnaround_days} onChange={(e) => update({ turnaround_days: Number(e.target.value) })}>
                  {[2, 3, 5, 7, 10, 14, 21, 30].map((days) => (
                    <option key={days} value={days}>{days} days</option>
                  ))}
                </select>
              </label>
              <label className="text-sm md:col-span-2">
                <span className="text-gray-300">Headline</span>
                <input className={`${inputClass} mt-1`} value={profile.headline ?? ""} onChange={(e) => update({ headline: e.target.value })} maxLength={140} placeholder="Skincare and wellness creator — calm, real-skin routines" />
              </label>
              <label className="text-sm md:col-span-2">
                <span className="text-gray-300">About you</span>
                <textarea
                  className={`${inputClass} mt-1 min-h-24`}
                  value={profile.bio ?? ""}
                  onChange={(e) => update({ bio: e.target.value })}
                  maxLength={600}
                  placeholder="What you make, who you've made it for, how you work with brands. Shown on your profile."
                />
              </label>
              <label className="text-sm">
                <span className="text-gray-300">Based in</span>
                <input className={`${inputClass} mt-1`} value={profile.location ?? ""} onChange={(e) => update({ location: e.target.value })} maxLength={80} />
              </label>
              <label className="text-sm">
                <span className="text-gray-300">Languages</span>
                <input className={`${inputClass} mt-1`} value={languages} onChange={(e) => { setLanguages(e.target.value); changed(); }} placeholder="English, Spanish" />
              </label>
            </div>
          </Panel>

          <Panel title="What you make" description="Up to eight niches.">
            <div className="flex flex-wrap gap-2">
              {Object.entries(NICHES).map(([key, label]) => (
                <button
                  type="button"
                  key={key}
                  aria-pressed={profile.niches.includes(key)}
                  onClick={() => update({ niches: toggle(profile.niches, key, 8) })}
                  className={`rounded-full border px-3 py-1 text-xs ${profile.niches.includes(key) ? "border-red-500 bg-red-500/15 text-white" : "border-white/15 text-gray-300"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <fieldset>
                <legend className="text-sm text-gray-300">Formats</legend>
                <div className="mt-2 flex flex-wrap gap-3 text-sm">
                  {Object.entries(FORMAT_LABELS).map(([key, label]) => (
                    <label key={key} className="flex items-center gap-2">
                      <input type="checkbox" className="accent-red-500" checked={profile.formats.includes(key)} onChange={() => update({ formats: toggle(profile.formats, key, 3) })} />
                      {label}
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset>
                <legend className="text-sm text-gray-300">Platforms you create for</legend>
                <div className="mt-2 space-y-2 text-sm">
                  {(Object.keys(PLATFORMS) as Platform[]).map((platform) => (
                    <div key={platform} className="flex items-center gap-2">
                      <label className="flex w-28 items-center gap-2">
                        <input type="checkbox" className="accent-red-500" checked={profile.platforms.includes(platform)} onChange={() => update({ platforms: toggle(profile.platforms, platform, 3) })} />
                        {PLATFORMS[platform].label}
                      </label>
                      <input
                        className={`${inputClass} py-1 text-xs`}
                        value={profile.social_handles[platform] ?? ""}
                        onChange={(e) => update({ social_handles: { ...profile.social_handles, [platform]: e.target.value } })}
                        placeholder="@handle"
                        aria-label={`${PLATFORMS[platform].label} handle`}
                      />
                    </div>
                  ))}
                </div>
              </fieldset>
            </div>
          </Panel>

          <Panel
            title="Rates and your agent"
            description="Set your price per piece once. Your agent prices every brief from it and answers the brand's agent for you. Try a brief below to see exactly what you'd be paid."
          >
            <div className="grid gap-3 md:grid-cols-2">
              {(Object.keys(RATE_KEYS) as RateKey[]).map((key) => (
                <label key={key} className="text-sm">
                  <span className="text-gray-300">{RATE_KEYS[key].label}</span>
                  <input
                    className={`${inputClass} mt-1`}
                    type="number"
                    min={10}
                    step="5"
                    value={rates[key] ?? ""}
                    onChange={(e) => {
                      setRates({ ...rates, [key]: e.target.value });
                      changed();
                    }}
                    placeholder="Leave empty if you don't offer it"
                  />
                  <span className="mt-1 block text-[11px] text-gray-500">{RATE_KEYS[key].hint}</span>
                  {Number(rates[key]) > 0 && feePercent > 0 && (
                    <span className="mt-0.5 block text-[11px] text-gray-400">
                      You receive {formatUsd(Math.round(Number(rates[key]) * 100) - feeFor(Math.round(Number(rates[key]) * 100), feePercent))} per piece after the fee
                    </span>
                  )}
                </label>
              ))}
              <label className="text-sm">
                <span className="text-gray-300">Least you&apos;ll take for a whole job</span>
                <input className={`${inputClass} mt-1`} type="number" min={0} step="5" value={minimum} onChange={(e) => { setMinimum(e.target.value); changed(); }} placeholder="Optional" />
              </label>
              <label className="text-sm">
                <span className="text-gray-300">How far below your price your agent may go to fit a budget</span>
                <select className={`${inputClass} mt-1`} value={profile.flexibility_percent} onChange={(e) => update({ flexibility_percent: Number(e.target.value) })}>
                  {[0, 5, 10, 15, 20, 25, 30].map((percent) => (
                    <option key={percent} value={percent}>{percent === 0 ? "Not at all" : `Up to ${percent}%`}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="mt-4 flex cursor-pointer items-start gap-3 text-sm">
              <input type="checkbox" className="mt-1 h-4 w-4 accent-red-500" checked={profile.agent_can_accept} onChange={(e) => update({ agent_can_accept: e.target.checked })} />
              <span>
                <span className="text-white">Let my agent accept for me</span>
                <span className="block text-xs text-gray-400">
                  Brands can hire you straight away at a price your agent agreed within these rules. Off: you confirm
                  each job yourself within 48 hours.
                </span>
              </span>
            </label>
            <TryABrief
              feePercent={feePercent}
              terms={{ rates: rateCents, minimum_cents: minimumCents, flexibility_percent: profile.flexibility_percent, turnaround_days: profile.turnaround_days, agent_can_accept: profile.agent_can_accept }}
            />
          </Panel>

          <Panel title="Portfolio" description="Up to six of your marketplace listings, shown on your card.">
            {options.length === 0 ? (
              <p className="text-sm text-gray-400">
                Your approved marketplace listings show up here.{" "}
                {/* Saved first: leaving for the upload used to lose everything typed here. */}
                <button type="button" className="underline" disabled={saving} onClick={async () => { if (!dirty || (await save())) router.push("/creator/assets/create"); }}>
                  {dirty ? "Save and upload one" : "Upload one"}
                </button>
              </p>
            ) : (
              <div className="grid grid-cols-3 gap-2 md:grid-cols-6">
                {options.map((option) => {
                  const chosen = profile.portfolio_asset_ids.includes(option.id);
                  return (
                    <button
                      type="button"
                      key={option.id}
                      onClick={() => update({ portfolio_asset_ids: toggle(profile.portfolio_asset_ids, option.id, 6) })}
                      aria-pressed={chosen}
                      title={option.title}
                      className={`relative aspect-square overflow-hidden rounded-xl border ${chosen ? "border-red-500 ring-2 ring-red-500/40" : "border-white/10"}`}
                    >
                      <AssetTile media={option.media} title={option.title} label={option.content_type} />
                      {chosen && <span className="absolute right-1 top-1 rounded-full bg-rose-600 px-1.5 text-[11px] text-white">✓</span>}
                    </button>
                  );
                })}
              </div>
            )}
          </Panel>
        </div>

        <aside className="space-y-3">
          <FoundPanel
            steps={[
              { done: profile.open_to_briefs, text: "Open to briefs" },
              { done: profile.niches.length > 0, text: "At least one niche" },
              { done: Object.values(rateCents).some((cents) => Number(cents) > 0), text: "At least one rate" },
            ]}
            dirty={dirty}
          />
          {card?.level && <RecordPanel card={card} />}
          <p className="text-xs uppercase tracking-wide text-gray-500">What brands see</p>
          {card ? <CreatorCard card={card} /> : <p className="text-sm text-gray-400">Save to see your card.</p>}
          <p className="text-xs text-gray-500">
            Brands never see your rate card or your agent&apos;s rules. They see one price for their job: what your agent
            agreed, or the least you&apos;d take for it when their budget is too low.
          </p>
        </aside>
      </div>

      {/* Always in view while something isn't saved: the buttons at the top and the end were both off the screen. */}
      {dirty && (
        <div className="sticky bottom-3 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/15 bg-[#18181b] px-4 py-3 shadow-[0_12px_40px_rgba(0,0,0,0.6)] md:bottom-5 md:px-5">
          <p className="text-sm text-gray-200">{error ?? "Your changes aren't saved yet."}</p>
          <button className={primaryButtonClass} onClick={() => save()} disabled={saving}>
            {saving ? "Saving…" : "Save profile"}
          </button>
        </div>
      )}
    </div>
  );
}

/** The three things the matching agent needs before it can shortlist this creator. */
function FoundPanel({ steps, dirty }: { steps: Array<{ done: boolean; text: string }>; dirty: boolean }) {
  const ready = steps.every((step) => step.done);
  return (
    <Panel title="Can brands find you?">
      <p className={`text-sm ${ready && !dirty ? "text-emerald-300" : "text-gray-300"}`}>
        {ready ? (dirty ? "Yes, once you save." : "Yes. Matching agents can shortlist you.") : "Not yet. This is what's left:"}
      </p>
      <ul className="mt-3 space-y-2 text-sm">
        {steps.map((step) => (
          <li key={step.text} className={`flex items-center gap-2 ${step.done ? "text-gray-400" : "text-white"}`}>
            {step.done ? <Check className="h-4 w-4 text-emerald-400" aria-label="Done" /> : <Circle className="h-4 w-4 text-gray-500" aria-label="To do" />}
            {step.text}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** The creator's level, and exactly what the next one takes. */
function RecordPanel({ card }: { card: CreatorCardData }) {
  const level = card.level ?? "new";
  const next = LEVEL_ORDER[LEVEL_ORDER.indexOf(level) + 1];
  return (
    <Panel title="Your record">
      <div className="flex flex-wrap items-center gap-2">
        <LevelBadge level={level} label={CREATOR_LEVELS[level].label} />
        <RatingLine average={card.rating_average} count={card.rating_count} />
      </div>
      <p className="mt-2 text-xs text-gray-400">
        Built from your delivered KAIZORA campaigns and the reviews of the brands that hired you. The matching agent
        ranks you on it, alongside fit and price.
      </p>
      {next && (
        <p className="mt-2 text-xs text-gray-500">
          <span className="text-gray-300">Next: {CREATOR_LEVELS[next].label}.</span> {CREATOR_LEVELS[next].rule}
        </p>
      )}
      <Link href={`/campaigns/creators/${card.id}`} className={`${secondaryButtonClass} mt-3 w-full`}>
        See your public profile
      </Link>
    </Panel>
  );
}
