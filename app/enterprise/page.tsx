"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabaseClient";

// Enterprise is campaigns and bulk content management, not the marketplace (Charles 2026-11-30).
const PILLARS = [
  {
    eyebrow: "Campaign management",
    title: "Run every client's campaigns from one place",
    points: [
      "Briefs written by an agent in each client's voice and brand guidelines",
      "Creators matched and booked, or your own team in the Remix Studio",
      "Every piece reviewed, approved and paid per piece",
      "Approvals in steps: creative lead, client, legal",
      "Posting to Instagram, TikTok and YouTube, and the results fed back into the next brief",
      "A whole campaign localized into other languages in one go",
    ],
  },
  {
    eyebrow: "Bulk content management",
    title: "Every file, organized by client and campaign",
    points: [
      "Import thousands of files: folders, zips, Google Drive, Dropbox, S3, Figma",
      "Tagged by type, style, subject and format; duplicates dropped",
      "Scored by the Decision Layer, with usage rights checked",
      "Audited around the clock, with broken files repaired",
      "Shared with clients through private review links where they comment and approve",
      "Reports on output, spend and turnaround per client and campaign",
    ],
  },
];

const FEATURES = [
  {
    title: "Security first",
    body: "Team seats with roles and client limits, two-step sign-in, company sign-in (SSO with Okta, Microsoft Entra ID or Google Workspace), and an activity log of every change that nobody can edit.",
  },
  {
    title: "One workspace per client",
    body: "Each client or brand has its own page: campaigns, content, Studio projects, Decision Layer runs and review links, with a brand kit the agents follow.",
  },
  {
    title: "Private by default",
    body: "Your workspace is private. Work leaves it only through the client links your team makes, each with a password, an expiry and a view log.",
  },
  {
    title: "Your team, trained",
    body: "Built-in training modules with quizzes, so producers, reviewers and freelancers know the workflow from day one.",
  },
  {
    title: "Your own agents",
    body: "Connect your own AI agents over MCP or the command line with scoped keys: clients, campaigns, approvals, content and the Remix Studio.",
  },
  {
    title: "Reports",
    body: "Credits, Campaigns spend, output, turnaround and approval times by client and campaign, exported as CSV.",
  },
];

const STEPS = [
  { title: "Brief", body: "Pick the client. The brief agent writes the brief in their voice." },
  { title: "Produce", body: "Matched creators, or your team in the Remix Studio, on brand." },
  { title: "Approve", body: "Your team's steps, then the client on a private link." },
  { title: "Deliver", body: "Approved pieces are filed in the client's library." },
  { title: "Post", body: "Scheduled to each platform, localized where needed." },
  { title: "Learn", body: "How each post did feeds the next brief." },
];

const INTERESTS: Array<[string, string]> = [
  ["campaigns", "Campaign management for our clients"],
  ["bulk_library", "Bulk content import & organization"],
  ["ai_audit", "24/7 audit & repair"],
  ["decision_layer", "Decision Layer scoring at scale"],
  ["mcp", "MCP / API access for our agents"],
  ["own_model", "Using our own AI model"],
  ["private_vault", "Private client review links"],
  ["teams_security", "Team seats, roles, SSO & audit log"],
  ["approvals", "Approvals & client review"],
  ["reporting", "Cost & output reports by client"],
];

const fieldClass =
  "w-full px-3 md:px-4 py-2 md:py-3 bg-transparent border border-gray-800 rounded focus:outline-none focus:border-red-500 text-xs md:text-base text-white placeholder-gray-600 transition-colors";
const labelClass = "block text-xs md:text-sm text-gray-300 mb-1 md:mb-2";

export default function EnterprisePage() {
  const router = useRouter();
  // An Enterprise customer (the owner, or a teammate) is sent to their workspace: the sales page and its form are
  // for people who don't have one yet (Charles 2026-11-30: "If I already have an enterprise account why should I
  // see the form again"). "checking" until we know, so a customer never sees the form flash up.
  const [access, setAccess] = useState<"checking" | "none" | "customer">("checking");
  const hasLibrary = access === "customer";
  const [signedInEmail, setSignedInEmail] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: "",
    email: "",
    company: "",
    job_title: "",
    company_size: "",
    library_size: "",
    message: "",
    website: "",
  });
  const [interests, setInterests] = useState<string[]>([]);
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const { data } = await supabase.auth.getUser();
      if (!data.user) {
        setAccess("none");
        return;
      }
      setSignedInEmail(data.user.email ?? null);
      setForm((current) => ({ ...current, email: current.email || data.user!.email || "" }));
      // RLS lets a person read their own agency row and their own active memberships.
      const [{ data: account }, { data: memberships }] = await Promise.all([
        supabase.from("agency_accounts").select("status").eq("user_id", data.user.id).maybeSingle(),
        supabase.from("enterprise_members").select("id").eq("user_id", data.user.id).eq("status", "active").limit(1),
      ]);
      if (account?.status === "active" || (memberships ?? []).length > 0) {
        setAccess("customer");
        router.replace("/agency");
      } else {
        setAccess("none");
      }
    })();
  }, [router]);

  const update = (key: keyof typeof form) => (event: { target: { value: string } }) =>
    setForm((current) => ({ ...current, [key]: event.target.value }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setStatus("sending");
    setError(null);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const response = await fetch("/api/enterprise/contact", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({ ...form, interests }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Something went wrong.");
      setStatus("sent");
    } catch (err) {
      setStatus("error");
      setError((err as Error).message);
    }
  };

  if (access !== "none") {
    return (
      <div className="flex min-h-[60vh] items-center justify-center text-sm text-gray-400">
        {access === "customer" ? "Opening your Enterprise workspace…" : ""}
      </div>
    );
  }

  return (
    <div className="min-h-screen text-white">
      {/* Hero */}
      <section className="relative overflow-hidden px-3 pb-10 pt-10 md:px-6 md:pb-20 md:pt-24">
        <div className="pointer-events-none absolute left-1/2 top-0 h-[420px] w-[820px] -translate-x-1/2 rounded-full bg-[#121214] blur-[150px]" />
        <div className="relative mx-auto max-w-5xl text-center">
          <p className="text-xs uppercase tracking-[0.25em] text-red-400">KAIZORA Enterprise</p>
          <h1 className="mt-4 text-3xl leading-tight md:text-6xl font-semibold">
            Run every client&apos;s campaigns and content in one secure workspace.
          </h1>
          <p className="mx-auto mt-4 max-w-3xl text-sm font-light text-gray-400 md:mt-6 md:text-lg">
            For agencies and brands producing at scale: briefs, creators, production, approvals, posting and results
            for every campaign, and every file organized, scored and checked, by client. Your team works in one place,
            with roles, company sign-in and a full activity log.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <a href="#contact" className="rounded bg-rose-600 px-6 py-3 text-sm font-light text-white transition-colors hover:bg-rose-500 md:text-base">
              Talk to us
            </a>
            {hasLibrary && (
              <Link href="/agency" className="rounded border border-white/20 px-6 py-3 text-sm font-light text-gray-200 transition-colors hover:border-white/40 md:text-base">
                Open your workspace
              </Link>
            )}
          </div>
        </div>
      </section>

      {/* The two pillars */}
      <section className="px-3 pb-12 md:px-6 md:pb-20">
        <div className="mx-auto grid max-w-6xl gap-3 md:grid-cols-2 md:gap-5">
          {PILLARS.map((pillar) => (
            <div key={pillar.eyebrow} className="rounded-2xl border border-white/[0.06] bg-[#121214] p-6 md:p-8">
              <p className="text-xs uppercase tracking-[0.2em] text-red-400">{pillar.eyebrow}</p>
              <h2 className="mt-2 text-xl font-semibold md:text-2xl">{pillar.title}</h2>
              <ul className="mt-4 space-y-2.5">
                {pillar.points.map((point) => (
                  <li key={point} className="flex gap-2.5 text-sm text-gray-300">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-rose-500" aria-hidden />
                    {point}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      {/* How a campaign runs */}
      <section className="px-3 pb-12 md:px-6 md:pb-20">
        <div className="mx-auto max-w-6xl">
          <h2 className="text-xl font-semibold md:text-3xl">How a campaign runs</h2>
          <ol className="mt-6 grid gap-3 sm:grid-cols-3 md:mt-8 lg:grid-cols-6 md:gap-4">
            {STEPS.map((step, index) => (
              <li key={step.title} className="rounded-2xl border border-white/[0.06] bg-[#121214] p-5">
                <p className="text-xs text-red-400">0{index + 1}</p>
                <h3 className="mt-2 text-sm font-semibold md:text-base">{step.title}</h3>
                <p className="mt-1 text-xs text-gray-400 md:text-sm">{step.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* What's included */}
      <section className="px-3 pb-12 md:px-6 md:pb-24">
        <div className="mx-auto max-w-6xl">
          <h2 className="text-xl font-semibold md:text-3xl">Built for teams</h2>
          <div className="mt-6 grid gap-3 md:mt-8 md:grid-cols-3 md:gap-5">
            {FEATURES.map((feature) => (
              <div key={feature.title} className="rounded-2xl border border-white/[0.06] bg-[#121214] p-5 transition-colors hover:border-white/20 md:p-6">
                <h3 className="text-sm font-semibold text-white md:text-base">{feature.title}</h3>
                <p className="mt-2 text-xs leading-relaxed text-gray-400 md:text-sm">{feature.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Contact */}
      <section id="contact" className="scroll-mt-24 px-3 pb-16 md:px-6 md:pb-28">
        <div className="mx-auto max-w-3xl">
          <h2 className="text-xl font-light text-red-500 md:text-4xl">Talk to us about Enterprise</h2>
          <p className="mt-2 text-xs font-light text-gray-400 md:text-base">
            Tell us about your team, your clients and your campaigns. We&apos;ll come back within one business day to set
            up a walkthrough on your own work.
          </p>

          {status === "sent" ? (
            <div className="mt-6 rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-6">
              <p className="text-base text-emerald-100">Thanks, we&apos;ve got it.</p>
              <p className="mt-1 text-sm text-gray-300">A confirmation is on its way to {form.email}.</p>

              <p className="mt-5 text-xs uppercase tracking-[0.2em] text-gray-400">What happens next</p>
              <ol className="mt-3 space-y-3 text-sm text-gray-200">
                <li className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/20 text-xs">1</span>
                  We reply within one business day to set up a walkthrough on your own content.
                </li>
                <li className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/20 text-xs">2</span>
                  We switch on the Agency Library for the KAIZORA account that uses {form.email}.
                </li>
                <li className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/20 text-xs">3</span>
                  You get an email, and the Agency Library appears in your menu, ready for your first import.
                </li>
              </ol>

              {signedInEmail && signedInEmail.toLowerCase() === form.email.trim().toLowerCase() ? (
                <p className="mt-5 text-xs text-gray-400">
                  You&apos;re signed in with this email, so there&apos;s nothing else to do. You can check on your
                  request any time in your{" "}
                  <Link href="/agency" className="text-red-300 hover:text-red-200">
                    Agency Library
                  </Link>
                  .
                </p>
              ) : (
                <div className="mt-5 flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-black/30 p-4">
                  <p className="min-w-0 flex-1 text-xs text-gray-300">
                    {signedInEmail
                      ? `You're signed in as ${signedInEmail}. Access goes to the account that uses ${form.email}, so sign in with that one when it's ready.`
                      : `No KAIZORA account yet? Create one with ${form.email} now, so it's ready the moment we switch it on.`}
                  </p>
                  {!signedInEmail && (
                    <Link
                      href="/signup"
                      className="rounded-full bg-rose-600 px-4 py-2 text-xs font-medium text-white hover:bg-rose-500"
                    >
                      Create your account
                    </Link>
                  )}
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={submit} className="mt-6 space-y-3 md:space-y-4">
              {/* Honeypot: hidden from people, irresistible to bots. */}
              <div className="hidden" aria-hidden>
                <label>
                  Website
                  <input tabIndex={-1} autoComplete="off" value={form.website} onChange={update("website")} />
                </label>
              </div>

              <div className="grid gap-3 md:grid-cols-2 md:gap-4">
                <div>
                  <label htmlFor="ent-name" className={labelClass}>
                    Name <span className="text-red-500">*</span>
                  </label>
                  <input id="ent-name" required maxLength={120} className={fieldClass} value={form.name} onChange={update("name")} placeholder="Your name" />
                </div>
                <div>
                  <label htmlFor="ent-email" className={labelClass}>
                    Work email <span className="text-red-500">*</span>
                  </label>
                  <input id="ent-email" type="email" required maxLength={200} className={fieldClass} value={form.email} onChange={update("email")} placeholder="you@company.com" />
                </div>
                <div>
                  <label htmlFor="ent-company" className={labelClass}>
                    Company <span className="text-red-500">*</span>
                  </label>
                  <input id="ent-company" required maxLength={160} className={fieldClass} value={form.company} onChange={update("company")} placeholder="Brand or agency" />
                </div>
                <div>
                  <label htmlFor="ent-role" className={labelClass}>
                    Your role
                  </label>
                  <input id="ent-role" maxLength={120} className={fieldClass} value={form.job_title} onChange={update("job_title")} placeholder="e.g. Head of Creative Ops" />
                </div>
                <div>
                  <label htmlFor="ent-size" className={labelClass}>
                    Company size
                  </label>
                  <select id="ent-size" className={`${fieldClass} bg-black`} value={form.company_size} onChange={update("company_size")}>
                    <option value="">Choose…</option>
                    <option value="1-49">1–49 people</option>
                    <option value="50-249">50–249 people</option>
                    <option value="250-999">250–999 people</option>
                    <option value="1000-4999">1,000–4,999 people</option>
                    <option value="5000+">5,000+ people</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="ent-library" className={labelClass}>
                    Size of your content library
                  </label>
                  <select id="ent-library" className={`${fieldClass} bg-black`} value={form.library_size} onChange={update("library_size")}>
                    <option value="">Choose…</option>
                    <option value="<10k">Under 10,000 assets</option>
                    <option value="10k-100k">10,000–100,000 assets</option>
                    <option value="100k-1m">100,000–1 million assets</option>
                    <option value="1m+">Over 1 million assets</option>
                  </select>
                </div>
              </div>

              <fieldset>
                <legend className={labelClass}>What are you most interested in?</legend>
                <div className="grid gap-2 md:grid-cols-2">
                  {INTERESTS.map(([value, label]) => (
                    <label key={value} className="flex items-center gap-2 text-xs text-gray-300 md:text-sm">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-red-500"
                        checked={interests.includes(value)}
                        onChange={(event) =>
                          setInterests((current) =>
                            event.target.checked ? [...current, value] : current.filter((item) => item !== value),
                          )
                        }
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </fieldset>

              <div>
                <label htmlFor="ent-message" className={labelClass}>
                  Anything else we should know?
                </label>
                <textarea
                  id="ent-message"
                  rows={4}
                  maxLength={4000}
                  className={`${fieldClass} resize-none`}
                  value={form.message}
                  onChange={update("message")}
                  placeholder="Where your content lives today, what you want to do with it, timelines…"
                />
              </div>

              {status === "error" && error && <p className="text-sm text-red-400">{error}</p>}

              <button
                type="submit"
                disabled={status === "sending"}
                className="rounded bg-rose-600 px-5 py-2 text-xs font-light text-white transition-colors hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-50 md:px-8 md:py-3 md:text-base"
              >
                {status === "sending" ? "Sending…" : "Talk to us"}
              </button>
            </form>
          )}
        </div>
      </section>
    </div>
  );
}
