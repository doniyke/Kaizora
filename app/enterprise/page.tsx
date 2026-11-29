"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabaseClient";

const FEATURES = [
  {
    title: "Security first",
    body: "Team seats with roles and client limits, two-step sign-in, company sign-in (SSO with Okta, Microsoft Entra ID or Google Workspace), and an activity log of every change that nobody can edit.",
  },
  {
    title: "One workspace per client",
    body: "Each client or brand gets its own workspace: library files, Remix Studio projects, Campaigns, Decision Layer runs and client links, by campaign, with a brand kit the agents follow.",
  },
  {
    title: "Bulk import, organized for you",
    body: "Resumable uploads for multi-GB archives, plus Google Drive, Dropbox, S3 and Figma. Duplicates are dropped, every asset is tagged by type, style, subject and format, and folder names become clients and campaigns.",
  },
  {
    title: "The Decision Layer, at scale",
    body: "Each asset gets a 0–100 readiness score across six axes, with its biggest weakness and the next step, checked against the client's brand kit when you run it for them.",
  },
  {
    title: "Approvals and client review",
    body: "Approvals in several steps (creative lead, client, legal). Clients comment on each file and approve on a private link, no account needed.",
  },
  {
    title: "Usage-rights checks and 24/7 audit",
    body: "Faces, minors, logos, commercial music, watermarks and personal data are flagged before anything goes public; broken files are found and repaired around the clock, originals kept.",
  },
  {
    title: "Production at scale",
    body: "On-brand Remix Studio projects, multi-shot edits, a whole campaign dubbed into 18 languages in one go, creative tests, and post performance fed back to the agents.",
  },
  {
    title: "Reports",
    body: "Output, credits, Campaigns spend, turnaround and approval times by client and campaign, exported as CSV.",
  },
  {
    title: "Your agents, your model, your team trained",
    body: "Connect Claude, ChatGPT or in-house agents over MCP or the command line with scoped keys, run analysis on your own AI model, and onboard everyone with built-in training modules.",
  },
];

const STEPS = [
  { title: "Import", body: "Upload archives or connect your storage. Every file is fingerprinted once." },
  { title: "Organize & score", body: "AI tags, rights checks and Decision Layer scores, asset by asset." },
  { title: "Audit & fix", body: "Broken files are repaired or flagged — continuously, not once." },
  { title: "List or share", body: "Ready assets go to market, or to clients through private links. You decide." },
];

const INTERESTS: Array<[string, string]> = [
  ["bulk_library", "Bulk library import & organization"],
  ["ai_audit", "24/7 audit & repair"],
  ["decision_layer", "Decision Layer scoring at scale"],
  ["auto_listing", "Auto-listing & licensing revenue"],
  ["mcp", "MCP / API access for our agents"],
  ["own_model", "Using our own AI model"],
  ["private_vault", "Private Vault & client links"],
  ["teams_security", "Team seats, roles, SSO & audit log"],
  ["approvals", "Approvals & client review"],
  ["reporting", "Cost & output reports by client"],
];

const fieldClass =
  "w-full px-3 md:px-4 py-2 md:py-3 bg-transparent border border-gray-800 rounded focus:outline-none focus:border-red-500 text-xs md:text-base text-white placeholder-gray-600 transition-colors";
const labelClass = "block text-xs md:text-sm text-gray-300 mb-1 md:mb-2";

export default function EnterprisePage() {
  const [hasLibrary, setHasLibrary] = useState(false);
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
      if (!data.user) return;
      setSignedInEmail(data.user.email ?? null);
      setForm((current) => ({ ...current, email: current.email || data.user!.email || "" }));
      // RLS lets an account read its own agency row.
      const { data: account } = await supabase
        .from("agency_accounts")
        .select("status")
        .eq("user_id", data.user.id)
        .maybeSingle();
      setHasLibrary(account?.status === "active");
    })();
  }, []);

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

  return (
    <div className="min-h-screen text-white">
      {/* Hero */}
      <section className="relative overflow-hidden px-3 pb-10 pt-10 md:px-6 md:pb-20 md:pt-24">
        <div className="pointer-events-none absolute left-1/2 top-0 h-[420px] w-[820px] -translate-x-1/2 rounded-full bg-[#121214] blur-[150px]" />
        <div className="relative mx-auto max-w-5xl text-center">
          <p className="text-xs uppercase tracking-[0.25em] text-red-400">KAIZORA Enterprise</p>
          <h1 className="mt-4 text-3xl leading-tight md:text-6xl font-semibold">
            Every client, every campaign, one secure workspace.
          </h1>
          <p className="mx-auto mt-4 max-w-3xl text-sm font-light text-gray-400 md:mt-6 md:text-lg">
            For agencies and brands producing at scale. Bring in every file you own; KAIZORA organizes it by client,
            scores it with the Decision Layer, checks usage rights, and connects it to the Remix Studio, Campaigns,
            approvals and reports, with your team, roles and company sign-in.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <a href="#contact" className="rounded bg-rose-600 px-6 py-3 text-sm font-light text-white transition-colors hover:bg-rose-500 md:text-base">
              Talk to us
            </a>
            {hasLibrary && (
              <Link href="/agency" className="rounded border border-white/20 px-6 py-3 text-sm font-light text-gray-200 transition-colors hover:border-white/40 md:text-base">
                Open your library
              </Link>
            )}
          </div>
        </div>
      </section>

      {/* What's included */}
      <section className="px-3 pb-12 md:px-6 md:pb-24">
        <div className="mx-auto max-w-6xl">
          <h2 className="text-xl font-light md:text-3xl">What&apos;s included</h2>
          <div className="mt-6 grid gap-3 md:mt-10 md:grid-cols-3 md:gap-5">
            {FEATURES.map((feature) => (
              <div key={feature.title} className="rounded-2xl border border-white/10 bg-[#121214] p-5 md:p-6">
                <h3 className="text-sm font-medium text-white md:text-base">{feature.title}</h3>
                <p className="mt-2 text-xs font-light leading-relaxed text-gray-400 md:text-sm">{feature.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Built for your stack */}
      <section className="px-3 pb-12 md:px-6 md:pb-24">
        <div className="mx-auto grid max-w-6xl gap-3 md:grid-cols-2 md:gap-5">
          <div className="rounded-2xl border border-white/[0.08] bg-gradient-to-br from-white/[0.04] to-transparent p-6 md:p-8 bg-[#121214]">
            <p className="text-xs uppercase tracking-[0.2em] text-red-400">MCP</p>
            <h3 className="mt-2 text-lg font-light md:text-2xl">Your agents, connected to your library</h3>
            <p className="mt-3 text-xs font-light leading-relaxed text-gray-400 md:text-sm">
              Claude, ChatGPT, Gemini or your in-house agents work with KAIZORA directly over the Model Context
              Protocol: search the library, pull audit reports, start imports, re-score and list assets — with
              scoped API keys you control.
            </p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-[#121214] p-6 md:p-8">
            <p className="text-xs uppercase tracking-[0.2em] text-red-400">Bring your own model</p>
            <h3 className="mt-2 text-lg font-light md:text-2xl">Your content, your AI provider</h3>
            <p className="mt-3 text-xs font-light leading-relaxed text-gray-400 md:text-sm">
              KAIZORA runs on Gemini by default. Connect your own OpenAI, Anthropic, Azure OpenAI or Gemini key and
              your library&apos;s tagging, rights checks, scoring and listing copy run through the model your
              company has already approved.
            </p>
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="px-3 pb-12 md:px-6 md:pb-24">
        <div className="mx-auto max-w-6xl">
          <h2 className="text-xl font-light md:text-3xl">How it works</h2>
          <ol className="mt-6 grid gap-3 md:mt-10 md:grid-cols-4 md:gap-5">
            {STEPS.map((step, index) => (
              <li key={step.title} className="rounded-2xl border border-white/10 p-5 bg-[#121214]">
                <p className="text-xs text-red-400">0{index + 1}</p>
                <h3 className="mt-2 text-sm font-medium md:text-base">{step.title}</h3>
                <p className="mt-1 text-xs font-light text-gray-400 md:text-sm">{step.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Contact */}
      <section id="contact" className="scroll-mt-24 px-3 pb-16 md:px-6 md:pb-28">
        <div className="mx-auto max-w-3xl">
          <h2 className="text-xl font-light text-red-500 md:text-4xl">Talk to us about Enterprise</h2>
          <p className="mt-2 text-xs font-light text-gray-400 md:text-base">
            Tell us about your team and your library. We&apos;ll come back within one business day to set up a
            walkthrough on your own content.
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
