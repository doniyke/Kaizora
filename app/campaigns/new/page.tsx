"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { agencyFetch, postJson } from "@/lib/agency/client";
import {
  DEFAULT_RIGHTS,
  EXCLUSIVITY,
  FORMATS,
  GOALS,
  MAX_DELIVERABLES,
  NICHES,
  PLATFORMS,
  TERMS,
  TERRITORIES,
  USAGE,
  type CampaignGoal,
  type Exclusivity,
  type Platform,
  type RightsTerms,
  type Territory,
  type Usage,
} from "@/lib/campaigns/catalog";
import { CREATOR_POOLS, isCreatorPool, type CreatorPool } from "@/lib/campaigns/matching";
import { REUSE_PARTS, type ReusePart } from "@/lib/campaigns/historyRules";
import { trackEvent } from "@/lib/analytics/track";
import { rightsMultiplier } from "@/lib/campaigns/pricing";
import { STARTER, starterDueDate } from "@/lib/enterprise/homeRules";
import { inputClass, Notice, Panel, primaryButtonClass, secondaryButtonClass } from "../ui";

interface BrandOption {
  id: string;
  name: string;
}

/** "Run it again" (GET /api/campaigns/:id/reuse): a past campaign's parts. */
interface ReuseView {
  from: { id: string; name: string };
  parts: ReusePart[];
  name: string;
  brand_id: string | null;
  goal: CampaignGoal;
  product: string | null;
  notes: string | null;
  niches: string[];
  deliverable_plan: Array<{ format: string; quantity: number }>;
  budget_cents: number;
  revisions_included: number;
  rights: RightsTerms;
  posting: { time: string; timezone: string; spacing_hours: number };
  autopilot: boolean;
  creator_pool: string;
  creator: { id: string; name: string } | null;
  brief_title: string | null;
}

const FORMAT_GROUPS: Array<{ label: string; platform: Platform | null }> = [
  { label: "Instagram", platform: "instagram" },
  { label: "TikTok", platform: "tiktok" },
  { label: "YouTube", platform: "youtube" },
  { label: "Anywhere (ads, web, email)", platform: null },
];

function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function NewCampaignPage() {
  return (
    <Suspense>
      <NewCampaignForm />
    </Suspense>
  );
}

function NewCampaignForm() {
  const router = useRouter();
  // "Start a new campaign with …" from the creator directory or a profile.
  const searchParams = useSearchParams();
  const inviteParam = searchParams.get("invite");
  // "New campaign" from a client's workspace in Enterprise: that client, and the campaign's name.
  const brandParam = searchParams.get("brand");
  const nameParam = searchParams.get("name");
  // A starter campaign from the Enterprise home or the demo: a small first campaign, ready to change. ?pilot=1 is
  // its old address, from before the paid pilot took the name.
  const starter = searchParams.get("starter") === "1" || searchParams.get("pilot") === "1";
  // "Run it again" from History or a campaign's record.
  const fromParam = searchParams.get("from");
  const [reuse, setReuse] = useState<ReuseView | null>(null);
  const [parts, setParts] = useState<ReusePart[]>([]);
  const [invite, setInvite] = useState<{ id: string; name: string } | null>(null);
  const [pool, setPool] = useState<CreatorPool>("everyone");
  const [teamCount, setTeamCount] = useState<number | null>(null);
  const [brands, setBrands] = useState<BrandOption[]>([]);
  const [isAgency, setIsAgency] = useState(false);
  const [brandId, setBrandId] = useState<string>("new");
  const [brand, setBrand] = useState({ name: "", website: "", industry: "", description: "", audience: "", voice: "" });

  const [name, setName] = useState(() => (nameParam ?? (starter ? STARTER.name : "")).slice(0, 120));
  const [goal, setGoal] = useState<CampaignGoal>("awareness");
  const [product, setProduct] = useState("");
  const [notes, setNotes] = useState("");
  const [quantities, setQuantities] = useState<Record<string, number>>(() => (starter ? { ...STARTER.quantities } : {}));
  const [niches, setNiches] = useState<string[]>([]);
  const [budget, setBudget] = useState("");
  const [dueDate, setDueDate] = useState(() => (starter ? starterDueDate(Date.now()) : ""));
  const [revisions, setRevisions] = useState(2);
  const [rights, setRights] = useState<RightsTerms>(DEFAULT_RIGHTS);
  const [autopilot, setAutopilot] = useState(true);
  const [posting, setPosting] = useState({ start_date: "", time: "17:00", timezone: browserTimeZone(), spacing_hours: 24 });

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    agencyFetch<{ brands: BrandOption[]; is_agency: boolean }>("/api/campaigns/brands")
      .then((data) => {
        setBrands(data.brands);
        setIsAgency(data.is_agency);
        const asked = brandParam ? data.brands.find((b) => b.id === brandParam) : undefined;
        // A brand already chosen (from a campaign being run again) stays.
        if (asked) setBrandId(asked.id);
        else if (data.brands.length > 0) setBrandId((current) => (current !== "new" ? current : data.brands[0].id));
      })
      .catch(() => undefined);
    agencyFetch<{ count: number }>("/api/campaigns/team")
      .then((data) => setTeamCount(data.count))
      .catch(() => setTeamCount(0));
    // Loaded once; the brand asked for in the URL is read with them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!inviteParam || !UUID.test(inviteParam)) return;
    let cancelled = false;
    agencyFetch<{ card: { id: string; display_name: string } }>(`/api/campaigns/creators/${inviteParam}`)
      .then((data) => {
        if (!cancelled) setInvite({ id: data.card.id, name: data.card.display_name });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [inviteParam]);

  /** Fill in (or clear) what one part of a past campaign gives. */
  function applyPart(part: ReusePart, on: boolean, past: ReuseView) {
    if (part === "deliverables") setQuantities(on ? Object.fromEntries(past.deliverable_plan.map((row) => [row.format, row.quantity])) : {});
    if (part === "budget") {
      setBudget(on ? String(Math.round(past.budget_cents) / 100) : "");
      setRevisions(on ? past.revisions_included : 2);
      setRights(on ? past.rights : DEFAULT_RIGHTS);
    }
    if (part === "creator") setInvite(on ? past.creator : null);
    if (part === "posting") setPosting((current) => (on ? { ...current, ...past.posting } : { start_date: "", time: "17:00", timezone: browserTimeZone(), spacing_hours: 24 }));
    if (part === "settings") {
      setAutopilot(on ? past.autopilot : true);
      setPool(on && isCreatorPool(past.creator_pool) ? past.creator_pool : "everyone");
    }
  }

  useEffect(() => {
    if (!fromParam || !UUID.test(fromParam)) return;
    let cancelled = false;
    agencyFetch<ReuseView>(`/api/campaigns/${fromParam}/reuse`)
      .then((past) => {
        if (cancelled) return;
        setReuse(past);
        setParts(past.parts);
        // The basics always come over; each part below can be left out.
        setName(past.name);
        if (past.brand_id) setBrandId(past.brand_id);
        setGoal(past.goal);
        setProduct(past.product ?? "");
        setNotes(past.notes ?? "");
        setNiches(past.niches);
        for (const part of past.parts) applyPart(part, true, past);
      })
      .catch((err: Error) => setError(`The campaign to run again couldn't be loaded: ${err.message}`));
    return () => {
      cancelled = true;
    };
  }, [fromParam]);

  function togglePart(part: ReusePart, on: boolean) {
    if (!reuse) return;
    setParts((current) => (on ? [...current, part] : current.filter((p) => p !== part)));
    applyPart(part, on, reuse);
  }

  const plan = useMemo(
    () => Object.entries(quantities).filter(([, quantity]) => quantity > 0).map(([format, quantity]) => ({ format, quantity })),
    [quantities],
  );
  const pieces = plan.reduce((sum, row) => sum + row.quantity, 0);
  const [minDate] = useState(() => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10));

  function setQuantity(format: string, next: number) {
    setQuantities((current) => {
      const others = pieces - (current[format] ?? 0);
      const allowed = Math.max(0, Math.min(6, next, MAX_DELIVERABLES - others));
      return { ...current, [format]: allowed };
    });
  }

  function toggleNiche(key: string) {
    setNiches((current) => (current.includes(key) ? current.filter((item) => item !== key) : current.length < 6 ? [...current, key] : current));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    const budgetCents = Math.round(Number(budget) * 100);
    if (!name.trim()) return setError("Give the campaign a name.");
    if (brandId === "new" && !brand.name.trim()) return setError(`Tell us the ${isAgency ? "client" : "brand"}'s name.`);
    if (pieces === 0) return setError("Add at least one deliverable.");
    if (!Number.isFinite(budgetCents) || budgetCents < 2500) return setError("Set a budget of at least $25.");

    setSaving(true);
    try {
      const created = await postJson<{ id: string }>("/api/campaigns", {
        name,
        ...(brandId === "new" ? { brand } : { brand_id: brandId }),
        goal,
        product,
        notes,
        niches,
        deliverable_plan: plan,
        budget_cents: budgetCents,
        due_date: dueDate || null,
        revisions_included: revisions,
        rights,
        autopilot,
        posting: { ...posting, start_date: posting.start_date || null },
        creator_pool: pool,
        ...(invite ? { invite_creator_ids: [invite.id] } : {}),
        ...(reuse ? { reuse_from: reuse.from.id, reuse_parts: parts } : {}),
      });
      trackEvent("campaign_created", reuse ? "run again" : starter ? "starter" : undefined);
      router.push(`/campaigns/${created.id}`);
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  const who = isAgency ? "client" : "brand";

  return (
    <form onSubmit={submit} className="space-y-4 md:space-y-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-light">New campaign</h2>
        <Link href="/campaigns" className="text-sm text-gray-400 hover:text-white">
          Cancel
        </Link>
      </div>
      {reuse && (
        <Panel
          title={`Running ${reuse.from.name} again`}
          description="The client, goal, product and notes are filled in from it. Choose what else to reuse; change anything below."
        >
          <ul className="grid gap-2 md:grid-cols-2">
            {reuse.parts.map((part) => (
              <li key={part}>
                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2.5 text-sm has-checked:border-rose-500/40">
                  <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-rose-500" checked={parts.includes(part)} onChange={(e) => togglePart(part, e.target.checked)} />
                  <span>
                    <span className="block text-white">
                      {REUSE_PARTS[part].label}
                      {part === "creator" && reuse.creator ? `: ${reuse.creator.name}` : ""}
                    </span>
                    <span className="block text-xs text-gray-500">{REUSE_PARTS[part].hint}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {starter && (
        <Notice>
          A starter campaign: three short videos for one client, due in three weeks, so you can see the whole flow with real creators. Your agents
          find the creators and agree the prices; you approve the brief, the creator and the final cut. Add the product and a budget, and
          change anything you like.
        </Notice>
      )}

      <Panel
        title={isAgency ? "Which client is it for?" : "Which brand is it for?"}
        description={`The brief agent writes in this ${who}'s voice.${isAgency ? " Deliveries are filed in your library under this client." : ""}`}
      >
        {brands.length > 0 && (
          <div className="mb-4 flex flex-wrap gap-2">
            {brands.map((option) => (
              <button
                type="button"
                key={option.id}
                onClick={() => setBrandId(option.id)}
                className={`rounded-full border px-3 py-1.5 text-sm ${brandId === option.id ? "border-red-500 bg-red-500/15 text-white" : "border-white/15 text-gray-300 hover:border-white/30"}`}
              >
                {option.name}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setBrandId("new")}
              className={`rounded-full border px-3 py-1.5 text-sm ${brandId === "new" ? "border-red-500 bg-red-500/15 text-white" : "border-white/15 text-gray-300 hover:border-white/30"}`}
            >
              + New {who}
            </button>
          </div>
        )}
        {brandId === "new" && (
          <div className="grid gap-3 md:grid-cols-2">
            <label className="text-sm">
              <span className="text-gray-300">Name</span>
              <input className={`${inputClass} mt-1`} value={brand.name} onChange={(e) => setBrand({ ...brand, name: e.target.value })} required maxLength={80} />
            </label>
            <label className="text-sm">
              <span className="text-gray-300">Website</span>
              <input className={`${inputClass} mt-1`} value={brand.website} onChange={(e) => setBrand({ ...brand, website: e.target.value })} placeholder="example.com" />
            </label>
            <label className="text-sm">
              <span className="text-gray-300">Industry</span>
              <input className={`${inputClass} mt-1`} value={brand.industry} onChange={(e) => setBrand({ ...brand, industry: e.target.value })} placeholder="Skincare" />
            </label>
            <label className="text-sm">
              <span className="text-gray-300">Audience</span>
              <input className={`${inputClass} mt-1`} value={brand.audience} onChange={(e) => setBrand({ ...brand, audience: e.target.value })} placeholder="Who you want to reach" />
            </label>
            <label className="text-sm md:col-span-2">
              <span className="text-gray-300">About the {who}</span>
              <textarea className={`${inputClass} mt-1 min-h-20`} value={brand.description} onChange={(e) => setBrand({ ...brand, description: e.target.value })} placeholder="What they sell, what they stand for" />
            </label>
            <label className="text-sm md:col-span-2">
              <span className="text-gray-300">Voice</span>
              <input className={`${inputClass} mt-1`} value={brand.voice} onChange={(e) => setBrand({ ...brand, voice: e.target.value })} placeholder="Warm and plain-spoken; never say “cheap”" />
            </label>
          </div>
        )}
      </Panel>

      <Panel title="What's the campaign?">
        <div className="grid gap-3 md:grid-cols-2">
          <label className="text-sm md:col-span-2">
            <span className="text-gray-300">Campaign name</span>
            <input className={`${inputClass} mt-1`} value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} placeholder="Summer launch" />
          </label>
          <fieldset className="md:col-span-2">
            <legend className="text-sm text-gray-300">Goal</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
              {(Object.keys(GOALS) as CampaignGoal[]).map((key) => (
                <label key={key} className={`cursor-pointer rounded-xl border p-3 text-sm ${goal === key ? "border-red-500 bg-[#121214]" : "border-white/10 hover:border-white/20"}`}>
                  <input type="radio" name="goal" value={key} checked={goal === key} onChange={() => setGoal(key)} className="sr-only" />
                  <span className="block text-white">{GOALS[key].label}</span>
                  <span className="mt-0.5 block text-xs text-gray-500">{GOALS[key].hint}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="text-sm">
            <span className="text-gray-300">What are you promoting?</span>
            <textarea className={`${inputClass} mt-1 min-h-24`} value={product} onChange={(e) => setProduct(e.target.value)} placeholder="The product or offer, and what makes it different" />
          </label>
          <label className="text-sm">
            <span className="text-gray-300">Anything else the creator should know?</span>
            <textarea className={`${inputClass} mt-1 min-h-24`} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Must-haves, things to avoid, links, an offer code" />
          </label>
        </div>
      </Panel>

      <Panel title="What should be made?" description={`Up to ${MAX_DELIVERABLES} pieces. Each format comes with the shape and length its platform needs; the check agent holds deliveries to it.`}>
        <div className="grid gap-4 md:grid-cols-2">
          {FORMAT_GROUPS.map((group) => (
            <div key={group.label}>
              <p className="mb-2 text-xs uppercase tracking-wide text-gray-500">{group.label}</p>
              <ul className="space-y-2">
                {FORMATS.filter((format) => format.platform === group.platform).map((format) => {
                  const quantity = quantities[format.key] ?? 0;
                  return (
                    <li key={format.key} className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2 ${quantity > 0 ? "border-white/[0.08] bg-[#121214]" : "border-white/10"}`}>
                      <div className="min-w-0">
                        <p className="text-sm text-white">{format.label}</p>
                        <p className="text-[11px] text-gray-500">
                          {[format.aspect, format.maxSeconds && format.modality !== "image" ? `up to ${format.maxSeconds} s` : null].filter(Boolean).join(" · ") || format.modality}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button type="button" className="h-7 w-7 rounded-full border border-white/15 text-gray-300 disabled:opacity-30" onClick={() => setQuantity(format.key, quantity - 1)} disabled={quantity === 0} aria-label={`One fewer ${format.label}`}>
                          −
                        </button>
                        <span className="w-4 text-center text-sm" aria-live="polite">{quantity}</span>
                        <button type="button" className="h-7 w-7 rounded-full border border-white/15 text-gray-300 disabled:opacity-30" onClick={() => setQuantity(format.key, quantity + 1)} disabled={pieces >= MAX_DELIVERABLES || quantity >= 6} aria-label={`One more ${format.label}`}>
                          +
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
        <p className="mt-3 text-xs text-gray-400">{pieces} piece{pieces === 1 ? "" : "s"} planned.</p>
      </Panel>

      <Panel title="Which creators?" description="Up to six niches. The matching agent looks for creators who make this kind of content.">
        <div className="flex flex-wrap gap-2">
          {Object.entries(NICHES).map(([key, label]) => (
            <button
              type="button"
              key={key}
              onClick={() => toggleNiche(key)}
              aria-pressed={niches.includes(key)}
              className={`rounded-full border px-3 py-1 text-xs ${niches.includes(key) ? "border-red-500 bg-red-500/15 text-white" : "border-white/15 text-gray-300 hover:border-white/30"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </Panel>

      <Panel title="Budget, timing and rights">
        <div className="grid gap-3 md:grid-cols-3">
          <label className="text-sm">
            <span className="text-gray-300">Budget (USD)</span>
            <input className={`${inputClass} mt-1`} type="number" min={25} step="1" value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="1500" required />
            <span className="mt-1 block text-[11px] text-gray-500">The most you&apos;ll pay for this campaign.</span>
          </label>
          <label className="text-sm">
            <span className="text-gray-300">Final files due</span>
            <input className={`${inputClass} mt-1`} type="date" min={minDate} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            <span className="mt-1 block text-[11px] text-gray-500">Sooner than a creator&apos;s usual turnaround costs more.</span>
          </label>
          <label className="text-sm">
            <span className="text-gray-300">Rounds of changes included</span>
            <select className={`${inputClass} mt-1`} value={revisions} onChange={(e) => setRevisions(Number(e.target.value))}>
              {[0, 1, 2, 3, 4, 5].map((rounds) => (
                <option key={rounds} value={rounds}>{rounds}</option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-5 grid gap-4 md:grid-cols-2">
          <fieldset>
            <legend className="text-sm text-gray-300">How you&apos;ll use the work</legend>
            <div className="mt-2 space-y-2">
              {(Object.keys(USAGE) as Usage[]).map((key) => (
                <label key={key} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm ${rights.usage === key ? "border-red-500 bg-[#121214]" : "border-white/10"}`}>
                  <input type="radio" name="usage" checked={rights.usage === key} onChange={() => setRights({ ...rights, usage: key })} className="mt-1 accent-red-500" />
                  <span>
                    <span className="block text-white">{USAGE[key].label}</span>
                    <span className="block text-xs text-gray-500">{USAGE[key].hint}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="space-y-3">
            <label className="block text-sm">
              <span className="text-gray-300">For how long</span>
              <select className={`${inputClass} mt-1`} value={rights.term_months} onChange={(e) => setRights({ ...rights, term_months: Number(e.target.value) })}>
                {TERMS.map((term) => (
                  <option key={term.months} value={term.months}>{term.label}</option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              <span className="text-gray-300">Where</span>
              <select className={`${inputClass} mt-1`} value={rights.territory} onChange={(e) => setRights({ ...rights, territory: e.target.value as Territory })}>
                {(Object.keys(TERRITORIES) as Territory[]).map((key) => (
                  <option key={key} value={key}>{TERRITORIES[key].label}</option>
                ))}
              </select>
            </label>
            <fieldset>
              <legend className="text-sm text-gray-300">Exclusivity</legend>
              <div className="mt-2 space-y-2">
                {(Object.keys(EXCLUSIVITY) as Exclusivity[]).map((key) => (
                  <label key={key} className="flex cursor-pointer items-start gap-2 text-sm">
                    <input type="radio" name="exclusivity" checked={rights.exclusivity === key} onChange={() => setRights({ ...rights, exclusivity: key })} className="mt-1 accent-red-500" />
                    <span>
                      <span className="text-white">{EXCLUSIVITY[key].label}</span>
                      <span className="block text-xs text-gray-500">{EXCLUSIVITY[key].hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <p className="text-xs text-gray-500">
              These rights put creators&apos; rates up {Math.round((rightsMultiplier(rights) - 1) * 100)}%.
            </p>
          </div>
        </div>
      </Panel>

      <Panel
        title="Creators"
        description="Who the matching agent shortlists once you approve the brief. You can also invite creators from Find creators at any time before you hire."
      >
        {invite && (
          <div className="mb-4">
            <Notice tone="success">
              Inviting {invite.name}: their agent prices this campaign when you approve the brief, and they go on the shortlist first.{" "}
              <button type="button" className="underline hover:text-white" onClick={() => setInvite(null)}>
                Don&apos;t invite
              </button>
            </Notice>
          </div>
        )}
        <div className="grid gap-2 md:grid-cols-3">
          {(Object.keys(CREATOR_POOLS) as CreatorPool[]).map((key) => (
            <label
              key={key}
              className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 text-sm ${pool === key ? "border-white/[0.08] bg-[#121214]" : "border-white/10"}`}
            >
              <input type="radio" name="creator_pool" className="mt-1 accent-red-500" checked={pool === key} onChange={() => setPool(key)} />
              <span>
                <span className="text-white">{CREATOR_POOLS[key].label}</span>
                <span className="mt-0.5 block text-xs text-gray-400">{CREATOR_POOLS[key].hint}</span>
              </span>
            </label>
          ))}
        </div>
        {pool !== "everyone" && teamCount === 0 && (
          <p className="mt-3 text-xs text-amber-200">
            You have no creators on your team yet.{" "}
            <Link href="/campaigns/creators" className="underline hover:text-white">
              Add them from Find creators
            </Link>
            {pool === "team_first" ? ", or every creator is shortlisted." : " before you approve the brief."}
          </p>
        )}
        {pool !== "everyone" && (teamCount ?? 0) > 0 && (
          <p className="mt-3 text-xs text-gray-400">
            {teamCount} creator{teamCount === 1 ? "" : "s"} on your team.{" "}
            <Link href="/campaigns/creators?view=team" className="underline hover:text-white">
              See them
            </Link>
          </p>
        )}
      </Panel>

      <Panel title="Autopilot" description="Agents run every step between your three approvals: the brief, the creator, and the final cut.">
        <label className="flex cursor-pointer items-start gap-3 text-sm">
          <input type="checkbox" checked={autopilot} onChange={(e) => setAutopilot(e.target.checked)} className="mt-1 h-4 w-4 accent-red-500" />
          <span>
            <span className="text-white">Run this campaign on autopilot</span>
            <span className="mt-0.5 block text-xs text-gray-400">
              Finds creators and agrees prices as soon as you approve the brief, sends deliveries back to the creator when
              they don&apos;t fit the platform, and posts approved work on your schedule.
            </span>
          </span>
        </label>
        {autopilot && (
          <div className="mt-4 grid gap-3 md:grid-cols-4">
            <label className="text-sm">
              <span className="text-gray-300">Start posting on</span>
              <input className={`${inputClass} mt-1`} type="date" min={minDate} value={posting.start_date} onChange={(e) => setPosting({ ...posting, start_date: e.target.value })} />
              <span className="mt-1 block text-[11px] text-gray-500">Empty: as soon as it&apos;s delivered.</span>
            </label>
            <label className="text-sm">
              <span className="text-gray-300">At</span>
              <input className={`${inputClass} mt-1`} type="time" value={posting.time} onChange={(e) => setPosting({ ...posting, time: e.target.value })} />
            </label>
            <label className="text-sm">
              <span className="text-gray-300">Time zone</span>
              <input className={`${inputClass} mt-1`} value={posting.timezone} onChange={(e) => setPosting({ ...posting, timezone: e.target.value })} />
            </label>
            <label className="text-sm">
              <span className="text-gray-300">One post every</span>
              <select className={`${inputClass} mt-1`} value={posting.spacing_hours} onChange={(e) => setPosting({ ...posting, spacing_hours: Number(e.target.value) })}>
                <option value={12}>12 hours</option>
                <option value={24}>day</option>
                <option value={48}>2 days</option>
                <option value={72}>3 days</option>
                <option value={168}>week</option>
              </select>
            </label>
          </div>
        )}
      </Panel>

      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex flex-wrap items-center justify-end gap-3">
        <Link href="/campaigns" className={secondaryButtonClass}>
          Cancel
        </Link>
        <button type="submit" disabled={saving} className={primaryButtonClass}>
          {saving ? "Creating…" : reuse && parts.includes("brief") ? "Create with the brief ready to review" : "Create and draft the brief"}
        </button>
      </div>
      <p className="text-right text-xs text-gray-500">
        Nothing is charged until you hire a creator. Platforms: {Object.values(PLATFORMS).map((platform) => platform.label).join(", ")}, or post it yourself.
      </p>
    </form>
  );
}
