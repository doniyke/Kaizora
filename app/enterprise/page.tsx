"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, PlayCircle } from "lucide-react";
import { supabase } from "@/lib/supabaseClient";
import { pilotEnded, pilotTier } from "@/lib/enterprise/pilotRules";
import { usePilotCheckout } from "@/app/components/enterprise/usePilotCheckout";
import { trackEvent } from "@/lib/analytics/track";
import LiveRun from "./_sections/LiveRun";
import { ClientLogos, KeyNumbers, Stories, useShowcase } from "./_sections/Proof";
import WorkGallery from "./_sections/WorkGallery";
import { EveryParty, Faq, PaidPilot, Procurement, Programs } from "./_sections/Sections";

// Enterprise is campaigns and bulk content management, not the marketplace (Charles 2026-11-30). The page is
// KAIZORA's own (Davis 2026-12-04: "must not be them, maybe something even better, following other people that have
// enterprise too"): a campaign running live in the hero, proof that is real (lib/enterprise/showcaseRules.ts), every
// party in one thread, the work itself, the paid pilot (lib/enterprise/pilotRules.ts), and what procurement asks.
const INTERESTS: Array<[string, string]> = [
  ["paid_pilot", "A one-month paid pilot"],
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
  "w-full rounded-xl border border-white/10 bg-black/40 px-4 py-3 text-sm text-white placeholder-gray-600 transition-colors focus:border-rose-500/60 focus:outline-none";
const labelClass = "mb-1.5 block text-sm text-gray-300";

/** What happens after the form, shown beside it. */
const NEXT_STEPS: Array<[string, string]> = [
  ["We reply within one business day", "A person from KAIZORA, not an autoresponder."],
  ["A walkthrough on your own work", "Your brands, your clients and the campaigns you run today, not a slide deck."],
  ["Your workspace, switched on", "On the KAIZORA account that uses your work email: a paid pilot, or the plan that fits."],
];

export default function EnterprisePage() {
  const router = useRouter();
  // An Enterprise customer (the owner, or a teammate) is sent to their workspace: the sales page and its form are
  // for people who don't have one yet (Charles 2026-11-30: "If I already have an enterprise account why should I
  // see the form again"). "checking" until we know, so a customer never sees the form flash up.
  const [access, setAccess] = useState<"checking" | "none" | "customer">("checking");
  const hasLibrary = access === "customer";
  const [signedInEmail, setSignedInEmail] = useState<string | null>(null);
  // From a pilot card (/enterprise?pilot=standard#contact): the pilot and its tier are filled in once the sign-in
  // check is done (the server draws the page without them, so the browser's first render must too).
  const [askedPilot, setAskedPilot] = useState<ReturnType<typeof pilotTier>>(null);
  const [interests, setInterests] = useState<string[]>([]);
  const showcase = useShowcase();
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
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const showPage = () => {
      const asked = pilotTier(new URLSearchParams(window.location.search).get("pilot"));
      if (asked) {
        setAskedPilot(asked);
        setInterests((current) => (current.includes("paid_pilot") ? current : [...current, "paid_pilot"]));
        setForm((current) => ({ ...current, message: current.message || `Pilot: ${asked.name}, $${asked.priceUsd.toLocaleString("en-US")} for 30 days.\n` }));
      }
      setAccess("none");
    };
    (async () => {
      // No sign-in kept in this browser: nothing to check over the network, the page shows at once.
      const { data: kept } = await supabase.auth.getSession();
      if (!kept.session) {
        showPage();
        return;
      }
      const { data } = await supabase.auth.getUser();
      if (!data.user) {
        showPage();
        return;
      }
      setSignedInEmail(data.user.email ?? null);
      setForm((current) => ({ ...current, email: current.email || data.user!.email || "" }));
      // RLS lets a person read their own agency row and their own active memberships.
      const [{ data: account }, { data: memberships }] = await Promise.all([
        supabase.from("agency_accounts").select("*").eq("user_id", data.user.id).maybeSingle(),
        supabase.from("enterprise_members").select("id").eq("user_id", data.user.id).eq("status", "active").limit(1),
      ]);
      // A paid pilot that has ended stays here, to pick a plan or another pilot.
      const ended = pilotEnded(account, Date.now());
      if ((account?.status === "active" && !ended) || (!ended && (memberships ?? []).length > 0)) {
        setAccess("customer");
        router.replace("/agency");
      } else {
        showPage();
      }
    })();
  }, [router]);

  // The page is drawn after the sign-in check, so the browser's own jump to an anchor (a pilot card's
  // /enterprise?pilot=standard#contact) found nothing to jump to: it's done here once the page is there.
  useEffect(() => {
    if (access !== "none" || !window.location.hash) return;
    document.getElementById(decodeURIComponent(window.location.hash.slice(1)))?.scrollIntoView({ block: "start" });
  }, [access]);

  // The paid pilot by card (lib/enterprise/pilot.ts): signed out, sign in first and come back to the card.
  const pilot = usePilotCheckout((tier) => `/enterprise?pilot=${tier}#pilot`);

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
      trackEvent("enterprise_contact");
      setStatus("sent");
    } catch (err) {
      setStatus("error");
      setError((err as Error).message);
    }
  };

  if (access === "customer") {
    return <div className="flex min-h-[60vh] items-center justify-center text-sm text-gray-400">Opening your Enterprise workspace…</div>;
  }

  // While "checking", the page is drawn but not shown: search engines and link previews read it from the server's
  // HTML (it was empty before), and a customer still never sees the form before being sent to their workspace.
  return (
    <div className={`min-h-screen text-white ${access === "checking" ? "invisible" : ""}`} aria-busy={access === "checking"}>
      {/* Hero: a campaign running, live */}
      <section className="relative overflow-hidden px-3 pb-12 pt-10 md:px-6 md:pb-20 md:pt-20">
        <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
          <div className="kz-orb-a absolute -left-40 top-0 h-[520px] w-[520px] rounded-full bg-rose-600/[0.08] blur-[140px]" />
          <div className="kz-orb-b absolute -right-40 top-40 h-[480px] w-[480px] rounded-full bg-fuchsia-500/[0.06] blur-[140px]" />
        </div>
        <div className="relative mx-auto grid max-w-6xl items-center gap-10 lg:grid-cols-[1fr_460px]">
          <div>
            <p className="text-xs uppercase tracking-[0.25em] text-rose-300">KAIZORA Enterprise</p>
            <h1 className="mt-4 text-4xl font-semibold leading-[1.05] tracking-tight md:text-6xl">
              Campaigns that <span className="kz-sheen-text">run themselves</span>. Your team stays in charge.
            </h1>
            <p className="mt-5 max-w-xl text-sm text-gray-300 md:text-lg">
              Agents write the brief in your client&apos;s voice, find the creators who fit, agree prices with the creators&apos; own agents, check every
              piece and schedule the posts. Your team, your creators and your clients work it through in one place.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <a href="#contact" className="inline-flex h-12 items-center gap-2 rounded-xl bg-rose-600 px-6 text-sm font-semibold text-white transition-colors hover:bg-rose-500">
                Talk to us <ArrowRight className="h-4 w-4" aria-hidden />
              </a>
              <Link href="/enterprise/demo" className="inline-flex h-12 items-center gap-2 rounded-xl border border-white/15 px-6 text-sm text-gray-100 transition-colors hover:border-white/30">
                <PlayCircle className="h-4 w-4" aria-hidden /> Watch a campaign run
              </Link>
              <a href="#pilot" className="inline-flex h-12 items-center px-2 text-sm text-gray-300 underline-offset-4 hover:text-white hover:underline">
                Start a paid pilot
              </a>
              {hasLibrary && (
                <Link href="/agency" className="inline-flex h-12 items-center rounded-xl border border-white/15 px-6 text-sm text-gray-100 hover:border-white/30">
                  Open your workspace
                </Link>
              )}
            </div>
          </div>
          <LiveRun />
        </div>
      </section>

      <div className="space-y-20 pb-20 md:space-y-28 md:pb-28">
        <ClientLogos clients={showcase.clients} />
        <KeyNumbers metrics={showcase.metrics} />
        <EveryParty />
        <WorkGallery videos={showcase.videos} />
        <Stories stories={showcase.stories} />
        <Programs />
        <PaidPilot onStart={(tier) => void pilot.start(tier, form.company.trim() || null)} starting={pilot.starting} error={pilot.error} />
        <Procurement />
        <Faq />
      </div>

      {/* Contact */}
      <section id="contact" className="scroll-mt-24 px-3 pb-16 md:px-6 md:pb-28">
        <div className="mx-auto grid max-w-6xl gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] lg:gap-14">
          <div>
            <p className="text-xs uppercase tracking-[0.25em] text-rose-300">Contact</p>
            <h2 className="mt-2 text-2xl font-semibold md:text-4xl">Talk to us about Enterprise</h2>
            <p className="mt-3 text-sm leading-relaxed text-gray-400 md:text-base">
              Tell us about your team, your clients and your campaigns. We&apos;ll come back within one business day to set
              up a walkthrough on your own work.
            </p>
            {askedPilot && (
              <div className="mt-6 rounded-2xl border border-rose-500/30 bg-rose-500/[0.06] p-4">
                <p className="text-xs uppercase tracking-[0.2em] text-rose-300">The pilot you picked</p>
                <p className="mt-1 text-base font-semibold text-white">
                  {askedPilot.name} · ${askedPilot.priceUsd.toLocaleString("en-US")} for 30 days
                </p>
                <p className="mt-1 text-sm text-gray-400">{askedPilot.pitch}</p>
              </div>
            )}
            <ol className="mt-8 space-y-5">
              {NEXT_STEPS.map(([title, body], i) => (
                <li key={title} className="flex gap-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/15 text-xs text-gray-300">{i + 1}</span>
                  <div>
                    <p className="text-sm font-medium text-white">{title}</p>
                    <p className="mt-0.5 text-sm text-gray-400">{body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>

          <div className="rounded-3xl border border-white/[0.06] bg-[#121214] p-5 md:p-7">
          {status === "sent" ? (
            <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-6">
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
            <form onSubmit={submit} className="space-y-4">
              {/* Honeypot: hidden from people, irresistible to bots. */}
              <div className="hidden" aria-hidden>
                <label>
                  Website
                  <input tabIndex={-1} autoComplete="off" value={form.website} onChange={update("website")} />
                </label>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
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
                  <select id="ent-size" className={`${fieldClass} bg-[#0d0d0f]`} value={form.company_size} onChange={update("company_size")}>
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
                  <select id="ent-library" className={`${fieldClass} bg-[#0d0d0f]`} value={form.library_size} onChange={update("library_size")}>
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
                    <label
                      key={value}
                      className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2.5 text-sm text-gray-300 transition-colors hover:border-white/15 has-checked:border-rose-500/40 has-checked:bg-rose-500/[0.06] has-checked:text-white"
                    >
                      <input
                        type="checkbox"
                        className="h-4 w-4 shrink-0 accent-rose-500"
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
                className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-rose-600 px-6 text-sm font-semibold text-white transition-colors hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
              >
                {status === "sending" ? "Sending…" : "Talk to us"}
                {status !== "sending" && <ArrowRight className="h-4 w-4" aria-hidden />}
              </button>
            </form>
          )}
          </div>
        </div>
      </section>
    </div>
  );
}
