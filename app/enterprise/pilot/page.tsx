"use client";

// Back from paying for a pilot (lib/enterprise/pilot.ts). The Stripe webhook usually switches the workspace on
// first; if it hasn't yet, this does (the same code, run once). Then: what the month includes and where to start.

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { ArrowRight, CheckCircle2, FolderInput, Megaphone, UserPlus } from "lucide-react";
import { supabase } from "@/lib/supabaseClient";
import { trackEvent } from "@/lib/analytics/track";

interface Pilot {
  tier: string;
  name: string;
  ends_at: string;
  seats: number;
  credits: number;
}

const card = "rounded-2xl border border-white/[0.06] bg-[#121214]";
/** The payment can take a moment to settle: ask again a few times before giving up. */
const TRIES = 6;

const FIRST_STEPS = [
  { icon: UserPlus, title: "Invite your team", text: "Give each person a role, and limit them to their clients.", href: "/agency/team" },
  { icon: FolderInput, title: "Bring in your files", text: "Folders, zips, Google Drive, Dropbox, S3 or Figma.", href: "/agency/import" },
  { icon: Megaphone, title: "Start a campaign", text: "The brief agent drafts it from a few lines.", href: "/campaigns/new" },
];

export default function PilotStartedPage() {
  return (
    <Suspense>
      <PilotStarted />
    </Suspense>
  );
}

function PilotStarted() {
  const router = useRouter();
  const sessionId = useSearchParams().get("session_id");
  const [pilot, setPilot] = useState<Pilot | null>(null);
  const [failed, setError] = useState<string | null>(null);
  const error = sessionId ? failed : "This page is where a pilot payment comes back to. Start one from the Enterprise page.";

  useEffect(() => {
    let cancelled = false;
    if (!sessionId) return;
    (async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) {
        router.replace(`/login?redirectTo=${encodeURIComponent(`/enterprise/pilot?session_id=${sessionId}`)}`);
        return;
      }
      for (let attempt = 1; attempt <= TRIES && !cancelled; attempt += 1) {
        const response = await fetch(`/api/enterprise/pilot?session_id=${encodeURIComponent(sessionId)}`, {
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        const body = await response.json().catch(() => ({}));
        if (cancelled) return;
        if (response.ok && body.pilot) {
          setPilot(body.pilot as Pilot);
          trackEvent("pilot_started", (body.pilot as Pilot).tier);
          return;
        }
        // 409: paid, but not settled yet. Anything else won't change by waiting.
        if (response.status !== 409 || attempt === TRIES) {
          setError(body.error || "We couldn't confirm the pilot. If you were charged, write to us and we'll switch it on.");
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 2500));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router, sessionId]);

  const ends = pilot ? new Date(pilot.ends_at).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : "";

  return (
    <main className="mx-auto max-w-3xl px-4 py-16 md:py-24">
      {!pilot && !error && (
        <div className={`${card} p-8 text-center`}>
          <p className="text-sm text-gray-300">Switching your workspace on…</p>
          <p className="mt-1 text-xs text-gray-500">This takes a few seconds once the payment settles.</p>
        </div>
      )}
      {error && (
        <div className={`${card} p-8`}>
          <p role="alert" className="text-sm text-red-200">
            {error}
          </p>
          <Link href="/enterprise#contact" className="mt-4 inline-flex text-sm text-white underline-offset-4 hover:underline">
            Write to us
          </Link>
        </div>
      )}
      {pilot && (
        <>
          <p className="text-xs uppercase tracking-[0.25em] text-rose-300">Your pilot is on</p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-white md:text-4xl">{pilot.name}</h1>
          <p className="mt-3 text-gray-400">
            Until {ends}: {pilot.seats} seats and {pilot.credits.toLocaleString("en-US")} credits for the month. The receipt is in your email.
          </p>
          <div className={`${card} mt-8 divide-y divide-white/[0.06]`}>
            {FIRST_STEPS.map(({ icon: Icon, title, text, href }) => (
              <Link key={title} href={href} className="flex items-center gap-4 p-5 transition-colors hover:bg-white/[0.02]">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-black/30">
                  <Icon className="h-4 w-4 text-gray-200" aria-hidden />
                </span>
                <span className="flex-1">
                  <span className="block text-sm font-semibold text-white">{title}</span>
                  <span className="block text-[13px] text-gray-400">{text}</span>
                </span>
                <ArrowRight className="h-4 w-4 text-gray-500" aria-hidden />
              </Link>
            ))}
          </div>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link
              href="/agency"
              className="inline-flex h-12 items-center gap-2 rounded-xl bg-rose-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-rose-500"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden /> Open your workspace
            </Link>
            <p className="text-xs text-gray-500">We&apos;ll be in touch this week to set it up with you.</p>
          </div>
        </>
      )}
    </main>
  );
}
