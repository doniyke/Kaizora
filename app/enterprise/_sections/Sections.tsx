// The Enterprise page's sections that don't depend on data. Every claim here is something the product does today.

import Link from "next/link";
import {
  AtSign,
  Bot,
  Building2,
  Check,
  FileCheck2,
  FolderKanban,
  Globe2,
  KeyRound,
  Languages,
  Link2,
  Lock,
  ScrollText,
  ShieldCheck,
  Sparkles,
  UserRound,
  Users,
  Wallet,
} from "lucide-react";
import { PILOT_DAYS, PILOT_TIERS, type PilotTierKey } from "@/lib/enterprise/pilotRules";

const eyebrow = "text-xs uppercase tracking-[0.25em] text-rose-300";
const h2 = "mt-2 text-2xl font-semibold md:text-4xl";

// ── Every party, one workspace ──────────────────────────────────────────────

const PARTIES = [
  {
    icon: Users,
    who: "Your team",
    lines: ["Roles for every seat: owner, admin, producer, reviewer, viewer", "A to-do list of what only you can do, most urgent first", "One thread per campaign, with @mentions that notify"],
  },
  {
    icon: UserRound,
    who: "Creators",
    lines: ["Matched to the brief and priced by their own agent", "Briefed, then paid per piece you approve", "Message your team in the campaign's thread"],
  },
  {
    icon: Building2,
    who: "Clients",
    lines: ["Review on a private link: password, expiry, view log", "Comment on each file, approve or ask for changes", "Their notes land in the same thread as your team's"],
  },
  {
    icon: Bot,
    who: "Agents",
    lines: ["Write the brief, find creators, agree prices", "Check every piece and schedule the posts", "Every move logged where everyone can see it"],
  },
];

export function EveryParty() {
  return (
    <section aria-labelledby="parties" className="px-3 md:px-6">
      <div className="mx-auto grid max-w-6xl gap-8 lg:grid-cols-[1fr_420px] lg:items-center">
        <div>
          <p className={eyebrow}>Coordination</p>
          <h2 id="parties" className={h2}>
            Your team, your creators, your clients and the agents. One thread.
          </h2>
          <p className="mt-3 max-w-2xl text-sm text-gray-400 md:text-base">
            Every campaign keeps its own conversation: plans made team-only, questions from the creator, the client&apos;s notes from their review
            link, each approval step and every agent move, in order. Nobody chases updates across email and chat.
          </p>
          <div className="mt-8 grid gap-3 sm:grid-cols-2">
            {PARTIES.map(({ icon: Icon, who, lines }) => (
              <div key={who} className="rounded-2xl border border-white/[0.06] bg-[#121214] p-5">
                <p className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Icon className="h-4 w-4 text-gray-300" aria-hidden /> {who}
                </p>
                <ul className="mt-3 space-y-1.5">
                  {lines.map((line) => (
                    <li key={line} className="flex gap-2 text-[13px] text-gray-400">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gray-500" aria-hidden /> {line}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
        <ThreadPreview />
      </div>
    </section>
  );
}

/** What a campaign thread looks like (an illustration, labeled as one). */
function ThreadPreview() {
  const rows: Array<{ who: string; role: string; text: string; tone: "team" | "creator" | "client" | "agent"; tag?: string }> = [
    { who: "Brief agent", role: "Agent", text: "Brief ready in Fernwood's voice: 3 short videos, due Apr 22.", tone: "agent" },
    { who: "Dana", role: "Producer", text: "@Sam can you check the claims line before we approve?", tone: "team", tag: "Team only" },
    { who: "Sam", role: "Reviewer", text: "Approved. Dropped “clinically proven”.", tone: "team", tag: "Team only" },
    { who: "Maya Torres", role: "Creator", text: "Filming Thursday. Daylight or bathroom light?", tone: "creator" },
    { who: "Priya (Fernwood)", role: "Client", text: "Love the opening. Show the bottle a second longer.", tone: "client", tag: "Asked for changes" },
  ];
  const dot = { team: "bg-white/[0.08] text-gray-200", creator: "bg-violet-500/15 text-violet-200", client: "bg-sky-500/15 text-sky-200", agent: "bg-white/[0.06] text-gray-400" };
  return (
    <figure className="rounded-3xl border border-white/10 bg-[#0d0d0f] p-4 md:p-5" aria-label="An example campaign thread">
      <p className="flex items-center justify-between text-[11px] uppercase tracking-[0.2em] text-gray-500">
        <span>Campaign thread</span>
        <span className="normal-case tracking-normal">Example</span>
      </p>
      <ol className="mt-4 space-y-3">
        {rows.map((row) => (
          <li key={row.who + row.text} className="flex gap-2.5">
            <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ${dot[row.tone]}`} aria-hidden>
              {row.tone === "agent" ? <Bot className="h-3.5 w-3.5" /> : row.who.slice(0, 1)}
            </span>
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-1.5 text-[11px] text-gray-500">
                <span className="text-gray-300">{row.who}</span> {row.role}
                {row.tag && (
                  <span className="inline-flex items-center gap-0.5 rounded-full border border-white/10 px-1.5 text-[10px]">
                    {row.tag === "Team only" && <Lock className="h-2.5 w-2.5" aria-hidden />} {row.tag}
                  </span>
                )}
              </p>
              <p className="mt-0.5 rounded-2xl border border-white/[0.06] bg-[#121214] px-3 py-2 text-[13px] text-gray-200">
                {row.text.split(/(@\w+)/).map((part, i) => (part.startsWith("@") ? <span key={i} className="text-rose-300">{part}</span> : part))}
              </p>
            </div>
          </li>
        ))}
      </ol>
      <p className="mt-4 flex items-center gap-1.5 border-t border-white/[0.06] pt-3 text-[12px] text-gray-500">
        <AtSign className="h-3.5 w-3.5" aria-hidden /> Mentions notify by email and in the app.
      </p>
    </figure>
  );
}

// ── What you can run ────────────────────────────────────────────────────────

const PROGRAMS = [
  { icon: Users, title: "Creator campaigns", text: "UGC and short video from vetted creators, matched to the brief and priced by the agents." },
  { icon: Sparkles, title: "AI-made campaigns", text: "Your Remix Studio agent makes every piece from your own products, people and footage. No creator needed." },
  { icon: Languages, title: "Localized campaigns", text: "One approved campaign, made again in other languages, with captions and dubbing." },
  { icon: FolderKanban, title: "Content library", text: "Import thousands of files by client and campaign: tagged, scored, checked for rights, duplicates dropped." },
  { icon: FileCheck2, title: "Client approvals", text: "Steps for your creative lead, the client and legal, each with its own reviewers." },
  { icon: KeyRound, title: "Your own agents", text: "Connect your AI agents over MCP or the command line, with keys scoped to what they may do." },
];

export function Programs() {
  return (
    <section aria-labelledby="programs" className="px-3 md:px-6">
      <div className="mx-auto max-w-6xl">
        <p className={eyebrow}>What you can run</p>
        <h2 id="programs" className={h2}>
          Every kind of campaign, for every client
        </h2>
        <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {PROGRAMS.map(({ icon: Icon, title, text }) => (
            <div key={title} className="group rounded-2xl border border-white/[0.06] bg-[#121214] p-6 transition-colors hover:border-white/20">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/[0.06] text-gray-200 transition-colors group-hover:bg-white group-hover:text-black">
                <Icon className="h-5 w-5" aria-hidden />
              </span>
              <h3 className="mt-4 text-base font-semibold">{title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-gray-400">{text}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── The paid pilot ──────────────────────────────────────────────────────────

/** onStart: pay by card (signed out: sign in first). starting: the tier on its way to Checkout. */
export function PaidPilot({ onStart, starting, error }: { onStart: (tier: PilotTierKey) => void; starting: PilotTierKey | null; error: string | null }) {
  return (
    <section id="pilot" aria-labelledby="pilot-title" className="scroll-mt-24 px-3 md:px-6">
      <div className="mx-auto max-w-6xl">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className={eyebrow}>Paid pilot</p>
            <h2 id="pilot-title" className={h2}>
              Run it at full scale for a month
            </h2>
            <p className="mt-3 max-w-2xl text-sm text-gray-400 md:text-base">
              {PILOT_DAYS} days on the real platform, with your clients, your team and real campaigns, as if you&apos;d signed. Pay by card and your workspace
              switches on at once; we help you set it up and review the results together at the end.
            </p>
          </div>
          <Link href="/pricing?for=business" className="text-sm text-gray-300 underline-offset-4 hover:text-white hover:underline">
            Compare business plans
          </Link>
        </div>
        {error && (
          <p role="alert" className="mt-6 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
            {error}
          </p>
        )}
        <div className="mt-8 grid gap-3 lg:grid-cols-3">
          {PILOT_TIERS.map((tier, index) => {
            const featured = index === 1;
            return (
              <div
                key={tier.key}
                className={`relative flex flex-col rounded-3xl border p-6 md:p-7 ${featured ? "border-white/25 bg-[#17171a]" : "border-white/[0.06] bg-[#121214]"}`}
              >
                {featured && <span className="absolute right-5 top-5 rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-black">Most teams</span>}
                <h3 className="text-sm font-semibold text-gray-200">{tier.name}</h3>
                <p className="mt-3">
                  <span className="text-4xl font-semibold tracking-tight">${tier.priceUsd.toLocaleString("en-US")}</span>
                  <span className="ml-1 text-sm text-gray-400">for {PILOT_DAYS} days</span>
                </p>
                <p className="mt-2 text-sm text-gray-300">{tier.pitch}</p>
                <p className="mt-4 text-[12px] text-gray-400">
                  {tier.credits.toLocaleString("en-US")} credits · {tier.seats} seats
                </p>
                <ul className="mt-4 flex-1 space-y-2 border-t border-white/[0.06] pt-4">
                  {tier.includes.map((line) => (
                    <li key={line} className="flex gap-2 text-[13px] text-gray-300">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" aria-hidden /> {line}
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  onClick={() => onStart(tier.key)}
                  disabled={starting !== null}
                  className={`mt-6 inline-flex h-11 items-center justify-center rounded-xl text-sm font-semibold transition-colors disabled:opacity-60 ${
                    featured ? "bg-rose-600 text-white hover:bg-rose-500" : "border border-white/15 text-gray-100 hover:border-white/30"
                  }`}
                >
                  {starting === tier.key ? "Opening checkout…" : `Start the ${tier.name.replace("Enterprise ", "")} pilot`}
                </button>
                <a href={`/enterprise?pilot=${tier.key}#contact`} className="mt-2 text-center text-xs text-gray-400 underline-offset-4 hover:text-white hover:underline">
                  Or talk to us first
                </a>
              </div>
            );
          })}
        </div>
        <ol className="mt-6 grid gap-3 md:grid-cols-3">
          {[
            ["Week 1", "Set up together: your clients, brand kits, team seats and the campaigns to run."],
            ["Weeks 2–3", "Run real campaigns: briefs, creators, pieces, approvals and posts."],
            ["Week 4", "Review the results with us and decide how to carry on."],
          ].map(([when, what]) => (
            <li key={when} className="rounded-2xl border border-white/[0.06] p-4">
              <p className="text-xs font-semibold text-white">{when}</p>
              <p className="mt-1 text-[13px] text-gray-400">{what}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

// ── Built to pass procurement ───────────────────────────────────────────────

const TRUST = [
  { icon: Users, title: "Roles and client limits", text: "Five roles, and seats limited to the clients they work on." },
  { icon: Globe2, title: "Company sign-in", text: "SSO with Okta, Microsoft Entra ID or Google Workspace." },
  { icon: ShieldCheck, title: "Two-step sign-in", text: "Required for the whole workspace with one switch." },
  { icon: ScrollText, title: "An activity log nobody can edit", text: "Every change, by whom and when, exportable." },
  { icon: Link2, title: "Private review links", text: "Each with a password, an expiry and a log of who viewed." },
  { icon: KeyRound, title: "Scoped keys for agents", text: "API and MCP keys limited to what they may touch." },
  { icon: Wallet, title: "Payments held per piece", text: "Creators are paid for each piece only when you approve it." },
  { icon: FileCheck2, title: "Rights on record", text: "Usage, territory and term recorded for every approved file." },
];

export function Procurement() {
  return (
    <section aria-labelledby="trust" className="px-3 md:px-6">
      <div className="mx-auto max-w-6xl">
        <p className={eyebrow}>Security and control</p>
        <h2 id="trust" className={h2}>
          Built to pass procurement
        </h2>
        <div className="mt-8 grid gap-px overflow-hidden rounded-3xl border border-white/[0.06] bg-white/[0.06] sm:grid-cols-2 lg:grid-cols-4">
          {TRUST.map(({ icon: Icon, title, text }) => (
            <div key={title} className="bg-[#0d0d0f] p-5">
              <Icon className="h-5 w-5 text-gray-300" aria-hidden />
              <h3 className="mt-3 text-sm font-semibold">{title}</h3>
              <p className="mt-1 text-[13px] text-gray-400">{text}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── Questions ───────────────────────────────────────────────────────────────

const FAQ: Array<[string, string]> = [
  [
    "How are creators paid, and what does KAIZORA take?",
    "You pay the agreed price when you hire. KAIZORA holds it and pays the creator for each piece when you approve it. Our fee comes out of the creator's price, not on top of yours.",
  ],
  [
    "Can we use our own creators and our own team?",
    "Yes. Shortlist from your own creators first, or only from them, and invite any creator by name. On Standard and Pro, hand a campaign to a teammate to make in-house.",
  ],
  [
    "What happens when no creator fits the brief?",
    "The matching agent tells you why, in plain words, and what would change it: a higher budget, your own Remix Studio agent making it, or a creator you invite. It keeps looking every day.",
  ],
  [
    "How do clients review the work?",
    "On a private link with a password and an expiry. They comment on each file, approve, or ask for changes, without a KAIZORA account. Their notes go straight into the campaign's thread.",
  ],
  [
    "Can we connect our own AI agents?",
    "Yes, over MCP or the command line, with keys scoped to clients, campaigns, approvals, content and the Remix Studio.",
  ],
  [
    "What does a pilot include?",
    `${PILOT_DAYS} days of the full platform at the tier you choose, with its credits and seats, set up with you in the first week and reviewed with you at the end.`,
  ],
];

export function Faq() {
  return (
    <section aria-labelledby="faq" className="px-3 md:px-6">
      <div className="mx-auto grid max-w-6xl gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] lg:gap-14">
        <div>
          <p className={eyebrow}>Questions</p>
          <h2 id="faq" className={h2}>
            What teams ask us
          </h2>
          <p className="mt-4 text-sm text-gray-400">
            Still deciding?{" "}
            <Link href="/enterprise/demo" className="text-white underline-offset-2 hover:underline">
              Watch a campaign run
            </Link>{" "}
            from brief to posting.
          </p>
        </div>
        <div className="divide-y divide-white/[0.06] rounded-2xl border border-white/[0.06] bg-[#121214]">
          {FAQ.map(([q, a]) => (
            <details key={q} className="group px-5 py-4">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-sm font-medium text-white">
                {q}
                <span className="text-gray-500 transition-transform group-open:rotate-45" aria-hidden>
                  +
                </span>
              </summary>
              <p className="mt-2 text-sm leading-relaxed text-gray-400">{a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
