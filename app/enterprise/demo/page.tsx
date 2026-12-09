"use client";

// Watch a campaign run (Charles 2026-11-30: "I had no confidence that the best creators for my brief would be
// found… or that there really was an agent to agent relationship… How could I easily set up a pilot or demo?").
// A sample brand and sample creators go through the same matching, pricing and negotiation rules a real campaign
// uses (lib/enterprise/demoCampaign.ts). Change the budget and the agents' answers change with it. Nothing is
// saved, sent or charged. Open to anyone, so an agency can show it to a client before a pilot.

import Link from "next/link";
import { Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowRight, Bot, CalendarClock, CheckCircle2, CircleAlert, Copy, FlaskConical, Link2, Pause, Play, PlayCircle, RotateCcw } from "lucide-react";
import AgentConversation from "@/app/components/enterprise/AgentConversation";
import MilestoneTrack from "@/app/components/enterprise/MilestoneTrack";
import { supabase } from "@/lib/supabaseClient";
import { formatUsd, type CampaignStatus } from "@/lib/campaigns/catalog";
import {
  cleanDemoName,
  dealLine,
  DEMO_BRAND,
  DEMO_BRIEF,
  DEMO_BUDGET,
  DEMO_NAME_MAX,
  demoLink,
  preparedLine,
  runDemo,
  type DemoDeal,
  type DemoRun,
  type DemoScore,
} from "@/lib/enterprise/demoCampaign";
import { milestones } from "@/lib/enterprise/homeRules";

const card = "rounded-2xl border border-white/[0.06] bg-[#121214]";
const primary =
  "inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 text-[13px] font-semibold text-white transition-colors hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-50";
const secondary =
  "inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-white/15 px-4 text-[13px] text-gray-200 transition-colors hover:border-white/30 hover:text-white disabled:cursor-not-allowed disabled:opacity-50";

const STEPS: Array<{ title: string; agent: string; status: CampaignStatus; seconds: number }> = [
  { title: "The brief", agent: "Brief agent", status: "brief_review", seconds: 9 },
  { title: "Finding the best creators", agent: "Matching agent", status: "matching", seconds: 10 },
  { title: "Agent to agent: agreeing a price", agent: "Your agent and the creators' agents", status: "choosing", seconds: 11 },
  { title: "Hired, and in production", agent: "You, then the creator", status: "in_production", seconds: 8 },
  { title: "Delivery: every piece checked", agent: "Check agent", status: "delivering", seconds: 11 },
  { title: "Posting, and what comes back", agent: "Posting agent", status: "delivered", seconds: 9 },
];

/** Reveals 1, 2, 3… items, one every `every` ms, from the moment it mounts (remount it to start again). */
function useReveal(count: number, every: number): number {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (shown >= count) return;
    const timer = setTimeout(() => setShown((n) => n + 1), shown === 0 ? 250 : every);
    return () => clearTimeout(timer);
  }, [shown, count, every]);
  return shown;
}

function AgentTag({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 px-2.5 py-1 text-[11px] text-gray-300">
      <span className="kz-live h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden />
      <Bot className="h-3 w-3" aria-hidden />
      {children}
    </span>
  );
}

function BudgetSlider({ budget, onChange }: { budget: number; onChange: (cents: number) => void }) {
  return (
    <label className="block rounded-xl border border-white/[0.08] bg-[#0d0d0f] p-3">
      <span className="flex items-center justify-between text-[12px] text-gray-400">
        <span>Your budget for the three pieces. Try another and watch the agents&apos; answers change.</span>
        <span className="ml-3 text-[15px] font-semibold tabular-nums text-white">{formatUsd(budget)}</span>
      </span>
      <input
        type="range"
        min={DEMO_BUDGET.min_cents}
        max={DEMO_BUDGET.max_cents}
        step={DEMO_BUDGET.step_cents}
        value={budget}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mt-2 w-full accent-rose-500"
        aria-label="Budget"
      />
    </label>
  );
}

// ── Step 1: the brief ───────────────────────────────────────────────────────

function BriefStep({ run, budget }: { run: DemoRun; budget: number }) {
  const lines: Array<[string, ReactNode]> = [
    ["Brand", `${DEMO_BRAND} (a sample brand)`],
    ["Campaign", DEMO_BRIEF.campaign],
    ["Product", DEMO_BRIEF.product],
    ["Audience", DEMO_BRIEF.audience],
    ["Key message", DEMO_BRIEF.message],
    ["Must show", DEMO_BRIEF.must.join(" · ")],
    ["Avoid", DEMO_BRIEF.avoid.join(" · ")],
    ["Pieces", run.pieces.join(", ")],
    ["Usage rights", run.rights],
    ["Budget and due date", `${formatUsd(budget)} · due ${new Date(`${run.dueDate}T12:00:00`).toLocaleDateString("en-US", { month: "long", day: "numeric" })}`],
  ];
  const shown = useReveal(lines.length, 420);
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <dl className={`${card} divide-y divide-white/[0.06] px-5`}>
        {lines.slice(0, shown).map(([label, value]) => (
          <div key={label} className="kz-rise grid gap-1 py-3 sm:grid-cols-[150px_minmax(0,1fr)]">
            <dt className="text-[12px] uppercase tracking-wider text-gray-400">{label}</dt>
            <dd className="text-[14px] text-gray-100">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="space-y-3 text-[14px] text-gray-300">
        <p>
          In your workspace the brief agent writes this from your client&apos;s brand kit, past results and your notes, in the
          client&apos;s voice.
        </p>
        <p>You edit anything, then approve it. Nothing goes to a creator before you do.</p>
      </div>
    </div>
  );
}

// ── Step 2: matching ────────────────────────────────────────────────────────

const POINTS: Array<[keyof Extract<DemoScore["result"], { eligible: true }>["facts"]["points"], string, number]> = [
  ["niche", "Niche", 25],
  ["platform", "Platforms", 20],
  ["budget", "Budget", 20],
  ["track_record", "Track record", 20],
  ["portfolio", "Portfolio", 10],
  ["timing", "Timing", 5],
];

function Initials({ name }: { name: string }) {
  return (
    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-[13px] font-semibold text-gray-100" aria-hidden>
      {name
        .split(" ")
        .map((part) => part[0])
        .join("")
        .slice(0, 2)}
    </span>
  );
}

function MatchStep({ run, budget, setBudget }: { run: DemoRun; budget: number; setBudget: (c: number) => void }) {
  const shown = useReveal(run.scores.length, 500);
  return (
    <div className="space-y-4">
      <BudgetSlider budget={budget} onChange={setBudget} />
      <ul className="grid gap-3 md:grid-cols-2">
        {run.scores.slice(0, shown).map((s) => (
          <li key={s.creator.user_id} className={`${card} kz-rise p-4 ${s.shortlisted ? "border-white/20" : "opacity-60"}`}>
            <div className="flex items-start gap-3">
              <Initials name={s.creator.name} />
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-medium text-white">
                  {s.creator.name} <span className="font-normal text-gray-400">· {s.level}</span>
                </span>
                <span className="block text-[12px] text-gray-400">{s.creator.headline}</span>
              </span>
              {s.result.eligible ? (
                <span className="text-right">
                  <span className="block text-2xl font-semibold tabular-nums text-white">{s.result.score}</span>
                  <span className="block text-[11px] text-gray-400">of 100</span>
                </span>
              ) : (
                <span className="rounded-full border border-white/10 px-2 py-0.5 text-[11px] text-gray-400">Not a fit</span>
              )}
            </div>
            {s.result.eligible && (
              <div className="mt-3 grid grid-cols-6 gap-1.5" aria-label="Points by part">
                {POINTS.map(([key, label, max]) => {
                  const points = s.result.eligible ? s.result.facts.points[key] : 0;
                  return (
                    <div key={key} title={`${label}: ${points} of ${max}`}>
                      <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                        <div className="h-full rounded-full bg-white/70 transition-[width] duration-700" style={{ width: `${(100 * points) / max}%` }} />
                      </div>
                      <p className="mt-1 truncate text-[10px] text-gray-400">{label}</p>
                    </div>
                  );
                })}
              </div>
            )}
            <ul className="mt-3 flex flex-wrap gap-1.5">
              {s.shortlisted && <li className="rounded-full bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white">Shortlisted</li>}
              {s.reasons.map((reason) => (
                <li key={reason} className="rounded-full bg-white/[0.06] px-2.5 py-1 text-[11px] text-gray-300">
                  {reason}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      <p className="text-[13px] text-gray-400">
        Out of 100: niche 25, platforms 20, budget 20, track record 20, portfolio 10, timing 5. Every point comes from what the creator
        says about themselves or has done on KAIZORA, and the facts are kept with the shortlist. Creators you invite, your own creators and
        creators whose work you approved before go first.
      </p>
    </div>
  );
}

// ── Step 3: agent to agent ──────────────────────────────────────────────────

function Negotiation({ deal, onHire, chosen }: { deal: DemoDeal; onHire: () => void; chosen: boolean }) {
  const shown = useReveal(deal.messages.length, 1100);
  const done = shown >= deal.messages.length;
  const agreed = deal.outcome.status !== "over_budget";
  return (
    <article className={`${card} flex flex-col p-4 ${chosen ? "border-white/30" : ""}`}>
      <header className="flex items-center gap-3">
        <Initials name={deal.creator.name} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-medium text-white">{deal.creator.name}</span>
          <span className="block text-[12px] text-gray-400">
            Full price {formatUsd(deal.price.ask_cents)} · lowest {formatUsd(deal.price.floor_cents)}
          </span>
        </span>
      </header>
      <div className="mt-4 min-h-[180px] flex-1">
        <AgentConversation creator={deal.creator.name} messages={deal.messages.slice(0, shown)} />
        {!done && (
          <p className="mt-3 flex items-center gap-2 text-[12px] text-gray-400" aria-live="polite">
            <span className="kz-live h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden /> The agents are talking…
          </p>
        )}
      </div>
      {done && (
        <footer className="kz-rise mt-4 border-t border-white/[0.06] pt-3">
          <p className={`flex items-start gap-2 text-[13px] ${agreed ? "text-gray-100" : "text-amber-200"}`}>
            {agreed ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" aria-hidden /> : <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />}
            {dealLine(deal)}
          </p>
          {agreed && (
            <button type="button" onClick={onHire} className={`${chosen ? primary : secondary} mt-3 w-full`}>
              {chosen ? `Hiring ${deal.creator.name}` : `Hire ${deal.creator.name}`}
            </button>
          )}
        </footer>
      )}
    </article>
  );
}

function NegotiationStep({
  run,
  budget,
  setBudget,
  chosen,
  onHire,
}: {
  run: DemoRun;
  budget: number;
  setBudget: (c: number) => void;
  chosen: string | null;
  onHire: (id: string) => void;
}) {
  return (
    <div className="space-y-4">
      <BudgetSlider budget={budget} onChange={setBudget} />
      {run.deals.length === 0 ? (
        <p className={`${card} p-5 text-[14px] text-gray-300`}>
          No creator fits a budget this small, so there&apos;s nobody to talk to. In a real campaign the matching agent tells you, and looks
          again every day.
        </p>
      ) : (
        <div className="grid gap-3 lg:grid-cols-3">
          {run.deals.map((deal) => (
            // A new budget starts each conversation again.
            <Negotiation key={`${deal.creator.user_id}-${budget}`} deal={deal} chosen={chosen === deal.creator.user_id} onHire={() => onHire(deal.creator.user_id)} />
          ))}
        </div>
      )}
      <p className="text-[13px] text-gray-400">
        Every amount is worked out in code from the creator&apos;s own rate card, the usage rights and your budget. The agents write the words
        around it, so neither can invent a price. A creator is never committed below the lowest price they set, and your agent never agrees
        above your budget: it leaves that call to you.
      </p>
    </div>
  );
}

// ── Step 4: hired ───────────────────────────────────────────────────────────

function Timeline({ items }: { items: Array<{ who: string; text: string }> }) {
  const shown = useReveal(items.length, 900);
  return (
    <ol className="space-y-4 border-l border-white/10 pl-5">
      {items.slice(0, shown).map((item) => (
        <li key={item.text} className="kz-rise relative">
          <span className="absolute -left-[25px] top-1 h-2.5 w-2.5 rounded-full bg-white/60" aria-hidden />
          <p className="text-[12px] text-gray-400">{item.who}</p>
          <p className="text-[14px] text-gray-100">{item.text}</p>
        </li>
      ))}
    </ol>
  );
}

function HiredStep({ deal, run }: { deal: DemoDeal; run: DemoRun }) {
  const price = formatUsd(deal.outcome.price_cents);
  const due = new Date(`${run.dueDate}T12:00:00`).toLocaleDateString("en-US", { month: "long", day: "numeric" });
  const items = [
    { who: "You", text: `Hired ${deal.creator.name} at ${price}.` },
    ...(deal.outcome.status === "needs_creator"
      ? [{ who: deal.creator.name, text: "Confirmed the job (creators have 48 hours to confirm)." }]
      : [{ who: `${deal.creator.name}'s agent`, text: "Had already agreed within the creator's own rules, so the job starts at once." }]),
    { who: "You", text: `Paid ${price}. KAIZORA holds it, and the creator is paid piece by piece as you approve each one.` },
    { who: deal.creator.name, text: `Making ${run.summary}, due ${due}.` },
  ];
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className={`${card} p-5`}>
        <Timeline items={items} />
      </div>
      <div className="space-y-3 text-[14px] text-gray-300">
        <p>The usage rights are recorded with the job, so every file that comes back carries them.</p>
        <p>KAIZORA&apos;s fee comes out of the creator&apos;s price. You pay the agreed price and nothing on top.</p>
      </div>
    </div>
  );
}

// ── Step 5: delivery ────────────────────────────────────────────────────────

const PIECE_LOOKS = ["from-rose-500/25 via-fuchsia-500/10 to-transparent", "from-amber-400/25 via-rose-400/10 to-transparent", "from-sky-400/25 via-violet-500/10 to-transparent"];

function DeliveryStep({ deal, run, approved, onApprove }: { deal: DemoDeal; run: DemoRun; approved: Set<number>; onApprove: (index: number) => void }) {
  const shown = useReveal(run.pieces.length, 1200);
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        {run.pieces.slice(0, shown).map((piece, index) => {
          // The second piece comes back in the wrong shape: the check agent sends it back, and the creator fixes it.
          // The wording is the check agent's own (lib/campaigns/checks.ts).
          const checks =
            index === 1
              ? [
                  { ok: false, text: `${piece} needs vertical 9:16, and this is widescreen 16:9. Sent back to the creator.` },
                  { ok: true, text: "New upload: vertical 9:16" },
                ]
              : [{ ok: true, text: "Vertical 9:16" }];
          const isApproved = approved.has(index);
          return (
            <article key={piece} className={`${card} kz-rise overflow-hidden`}>
              <div className={`relative flex aspect-[9/12] items-center justify-center bg-gradient-to-br ${PIECE_LOOKS[index % PIECE_LOOKS.length]}`}>
                <PlayCircle className="h-10 w-10 text-white/70" aria-hidden />
                <span className="absolute left-3 top-3 rounded-md bg-black/60 px-2 py-0.5 text-[11px] text-gray-200">{piece}</span>
                <span className="absolute bottom-3 left-3 text-[11px] text-white/70">Sample piece</span>
              </div>
              <div className="space-y-1.5 p-3">
                {[...checks, { ok: true, text: "Right length, and it plays to the end" }, { ok: true, text: "1080×1920, full HD, with sound" }].map((check) => (
                  <p key={check.text} className={`flex items-start gap-1.5 text-[12px] ${check.ok ? "text-gray-300" : "text-amber-200"}`}>
                    {check.ok ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" aria-hidden /> : <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />}
                    {check.text}
                  </p>
                ))}
                {isApproved ? (
                  <p className="kz-rise flex items-center gap-1.5 pt-1 text-[12px] font-medium text-emerald-200">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Approved: this piece&apos;s share is paid to {deal.creator.name}
                  </p>
                ) : (
                  <button type="button" onClick={() => onApprove(index)} className={`${secondary} mt-1 w-full`}>
                    Approve
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>
      <p className="text-[13px] text-gray-400">
        The check agent looks at every file before you do: shape, length, sharpness, sound and whether it plays to the end. A file that
        can&apos;t be used goes back to the creator. You watch each piece and approve it or ask for changes, and approved pieces go to your
        client&apos;s library with their usage rights.
      </p>
    </div>
  );
}

// ── Step 6: posting ─────────────────────────────────────────────────────────

function PostingStep({ run }: { run: DemoRun }) {
  const [start] = useState(() => {
    const d = new Date(`${run.dueDate}T17:00:00`);
    d.setDate(d.getDate() + 1);
    return d;
  });
  const posts = run.pieces.map((piece, index) => {
    const at = new Date(start.getTime() + index * 24 * 3_600_000);
    return { piece, at: at.toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) };
  });
  const shown = useReveal(posts.length, 700);
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <ul className={`${card} divide-y divide-white/[0.06] px-5`}>
        {posts.slice(0, shown).map((post) => (
          <li key={post.piece} className="kz-rise flex items-center gap-3 py-3">
            <CalendarClock className="h-4 w-4 shrink-0 text-gray-400" aria-hidden />
            <span className="flex-1 text-[14px] text-gray-100">{post.piece}</span>
            <span className="text-[13px] tabular-nums text-gray-300">{post.at}</span>
          </li>
        ))}
      </ul>
      <div className="space-y-3 text-[14px] text-gray-300">
        <p>The posting agent posts each piece on your connected accounts at your time, a day apart, and tells you if one fails.</p>
        <p>Results come back from the accounts you connect, and the brief agent uses them on the next campaign.</p>
      </div>
    </div>
  );
}

// ── The page ────────────────────────────────────────────────────────────────

/** A signed-in Enterprise customer ends on a starter campaign and their workspace; everyone else on "Talk to us". */
function useIsCustomer(): boolean {
  const [customer, setCustomer] = useState(false);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await supabase.auth.getUser();
      if (!data.user) return;
      const [{ data: account }, { data: memberships }] = await Promise.all([
        supabase.from("agency_accounts").select("status").eq("user_id", data.user.id).maybeSingle(),
        supabase.from("enterprise_members").select("id").eq("user_id", data.user.id).eq("status", "active").limit(1),
      ]);
      if (!cancelled) setCustomer(account?.status === "active" || (memberships ?? []).length > 0);
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  return customer;
}

/** Send the demo to a client: their name (and yours) on it, in a link to copy. */
function ShareDemo({ client, by }: { client: string | null; by: string | null }) {
  const [forName, setForName] = useState(client ?? "");
  const [byName, setByName] = useState(by ?? "");
  const [copied, setCopied] = useState(false);
  const [origin] = useState(() => (typeof window === "undefined" ? "" : window.location.origin));
  const link = demoLink(origin, forName, byName);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  const field = "h-10 w-full rounded-xl border border-white/10 bg-black/40 px-3 text-sm text-white placeholder-gray-500 focus:border-white/30 focus:outline-none";
  return (
    <section className={`${card} mt-6 p-5 md:p-6`} aria-labelledby="share-demo-title">
      <div className="flex items-center gap-2">
        <Link2 className="h-4 w-4 text-gray-300" aria-hidden />
        <h2 id="share-demo-title" className="text-sm font-semibold text-white">
          Show it to a client
        </h2>
      </div>
      <p className="mt-1 text-[13px] text-gray-400">Put their name on the demo and send the link before a meeting, or open it in one. Nothing they do is saved.</p>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <label className="text-xs text-gray-400">
          Client
          <input className={`${field} mt-1`} value={forName} maxLength={DEMO_NAME_MAX} onChange={(e) => setForName(e.target.value)} placeholder="Acme Beauty" />
        </label>
        <label className="text-xs text-gray-400">
          Your agency (optional)
          <input className={`${field} mt-1`} value={byName} maxLength={DEMO_NAME_MAX} onChange={(e) => setByName(e.target.value)} placeholder="Northwind Studio" />
        </label>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-xl border border-white/[0.06] bg-black/30 px-3 py-2.5 text-xs text-gray-300">{link}</code>
        <button type="button" onClick={() => void copy()} className={secondary} disabled={!origin}>
          <Copy className="h-4 w-4" aria-hidden /> {copied ? "Copied" : "Copy link"}
        </button>
      </div>
    </section>
  );
}

export default function EnterpriseDemoPage() {
  return (
    <Suspense>
      <EnterpriseDemo />
    </Suspense>
  );
}

function EnterpriseDemo() {
  // A demo for a client (?for=Acme&by=Northwind): their name on it, the sample brand standing in for them.
  const params = useSearchParams();
  const client = cleanDemoName(params.get("for"));
  const by = client ? cleanDemoName(params.get("by")) : null;
  const prepared = preparedLine(client, by);
  const [today] = useState(() => new Date());
  const [budget, setBudget] = useState(DEMO_BUDGET.default_cents);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [approved, setApproved] = useState<Set<number>>(new Set());
  const [finished, setFinished] = useState(false);
  const customer = useIsCustomer();

  const run = useMemo(() => runDemo(budget, today), [budget, today]);
  const agreed = run.deals.filter((d) => d.outcome.status !== "over_budget");
  // The creator picked, or the best one the agents agreed with.
  const deal = agreed.find((d) => d.creator.user_id === chosenId) ?? agreed[0] ?? null;
  // Without a deal there's nothing to hire: the demo stops at the negotiation.
  const lastStep = deal ? STEPS.length - 1 : 2;

  const go = (next: number) => {
    setStep(Math.max(0, Math.min(lastStep, next)));
    if (next > lastStep) setFinished(true);
  };

  // Playing: each step runs its course, delivery approves itself, and the next step follows.
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => {
      if (step === 4 && approved.size < run.pieces.length) {
        setApproved(new Set(run.pieces.map((_, i) => i)));
        return;
      }
      if (step >= lastStep) {
        setPlaying(false);
        setFinished(true);
        return;
      }
      setStep(step + 1);
    }, STEPS[step].seconds * 1000);
    return () => clearTimeout(timer);
  }, [playing, step, lastStep, approved, run.pieces]);

  const allApproved = approved.size >= run.pieces.length;
  const status: CampaignStatus = finished ? "completed" : STEPS[step].status;

  const restart = () => {
    setStep(0);
    setApproved(new Set());
    setChosenId(null);
    setFinished(false);
    setPlaying(true);
  };

  return (
    <div className="min-h-screen px-3 pb-16 pt-8 text-white md:px-6 md:pt-14">
      <div className="mx-auto max-w-6xl">
        <header className="text-center">
          <p className="text-[12px] font-semibold uppercase tracking-[0.25em] text-rose-400">KAIZORA Enterprise · Demo{client ? ` for ${client}` : ""}</p>
          <h1 className="mt-3 text-3xl font-semibold leading-tight tracking-tight md:text-5xl">Watch a campaign run, start to finish</h1>
          {prepared && <p className="mx-auto mt-3 max-w-3xl rounded-xl border border-white/[0.06] bg-[#121214] px-4 py-2.5 text-[13px] text-gray-300">{prepared}</p>}
          <p className="mx-auto mt-4 max-w-3xl text-[15px] text-gray-400 md:text-base">
            A sample brand and six sample creators, run through the same matching, pricing and negotiation rules as a real campaign. Change
            the budget and the agents&apos; answers change with it. Nothing here is saved, sent or charged.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            {playing ? (
              <button type="button" onClick={() => setPlaying(false)} className={secondary}>
                <Pause className="h-4 w-4" aria-hidden /> Pause
              </button>
            ) : (
              <button type="button" onClick={() => (finished ? restart() : setPlaying(true))} className={primary}>
                {finished ? <RotateCcw className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
                {finished ? "Watch again" : step === 0 ? "Play the whole campaign" : "Keep playing"}
              </button>
            )}
          </div>
        </header>

        <section className={`${card} mt-8 p-4 md:p-6`} aria-label="Where the campaign is">
          <MilestoneTrack milestones={milestones(status)} />
          <nav className="mt-2 flex flex-wrap gap-1.5" aria-label="Demo steps">
            {STEPS.map((s, index) => (
              <button
                key={s.title}
                type="button"
                disabled={index > lastStep}
                onClick={() => {
                  setPlaying(false);
                  setFinished(false);
                  go(index);
                }}
                aria-current={index === step && !finished ? "step" : undefined}
                className={`rounded-full px-3 py-1.5 text-[12px] transition-colors disabled:opacity-40 ${
                  index === step && !finished ? "bg-rose-600 font-semibold text-white" : "border border-white/10 text-gray-300 hover:border-white/25 hover:text-white"
                }`}
              >
                {index + 1}. {s.title}
              </button>
            ))}
          </nav>
        </section>

        {!finished && (
          <section id={step === 2 ? "negotiation" : undefined} className="mt-6" aria-live="polite">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-semibold md:text-2xl">
                {step + 1}. {STEPS[step].title}
              </h2>
              <AgentTag>{STEPS[step].agent}</AgentTag>
            </div>
            {/* Each step mounts fresh, so its reveal plays from the start. */}
            <div key={step}>
              {step === 0 && <BriefStep run={run} budget={budget} />}
              {step === 1 && <MatchStep run={run} budget={budget} setBudget={setBudget} />}
              {step === 2 && (
                <NegotiationStep
                  run={run}
                  budget={budget}
                  setBudget={(cents) => {
                    setBudget(cents);
                    setChosenId(null);
                  }}
                  chosen={chosenId}
                  onHire={(id) => {
                    setChosenId(id);
                    setPlaying(false);
                    go(3);
                  }}
                />
              )}
              {step === 3 && deal && <HiredStep deal={deal} run={run} />}
              {step === 4 && deal && (
                <DeliveryStep deal={deal} run={run} approved={approved} onApprove={(i) => setApproved((current) => new Set(current).add(i))} />
              )}
              {step === 5 && <PostingStep run={run} />}
            </div>
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  setPlaying(false);
                  go(step - 1);
                }}
                disabled={step === 0}
                className={secondary}
              >
                <ArrowLeft className="h-4 w-4" aria-hidden /> Back
              </button>
              <button
                type="button"
                onClick={() => {
                  setPlaying(false);
                  if (step >= lastStep) setFinished(true);
                  else go(step + 1);
                }}
                disabled={(step === 4 && !allApproved) || (step === 2 && !deal)}
                className={primary}
              >
                {step === 0 ? "Approve the brief" : step === 4 && !allApproved ? "Approve each piece to go on" : step >= lastStep ? "Finish" : "Next"}
                <ArrowRight className="h-4 w-4" aria-hidden />
              </button>
            </div>
          </section>
        )}

        {finished && (
          <section className={`${card} kz-rise mt-6 p-6 text-center md:p-10`}>
            <p className="text-[12px] font-semibold uppercase tracking-[0.25em] text-rose-400">That&apos;s a campaign</p>
            <h2 className="mt-3 text-2xl font-semibold md:text-4xl">The same agents, with {client ?? "your clients"} and real creators</h2>
            <p className="mx-auto mt-3 max-w-2xl text-[15px] text-gray-400">
              Start with a starter campaign: one client, three short videos. You approve the brief, the creator and the final cut, and you see every message the agents send.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <Link href="/campaigns/new?starter=1" className={primary}>
                <FlaskConical className="h-4 w-4" aria-hidden /> Start a starter campaign
              </Link>
              {customer ? (
                <Link href="/agency" className={secondary}>
                  Back to your workspace
                </Link>
              ) : (
                <Link href="/enterprise#contact" className={secondary}>
                  Talk to us about Enterprise
                </Link>
              )}
              <button type="button" onClick={restart} className={secondary}>
                <RotateCcw className="h-4 w-4" aria-hidden /> Watch again
              </button>
            </div>
          </section>
        )}

        <ShareDemo client={client} by={by} />
      </div>
    </div>
  );
}
