"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/lib/supabaseClient";
import { agencyFetch } from "@/lib/agency/client";
import { AgencyContext, type AgencyAccountView, type AgencyContextValue } from "./context";
import { panelClass, primaryButtonClass, secondaryButtonClass } from "./ui";

const TABS = [
  { href: "/agency", label: "Overview" },
  { href: "/agency/import", label: "Import" },
  { href: "/agency/library", label: "Library" },
  { href: "/agency/agents", label: "Agents" },
  { href: "/agency/audit", label: "Audit" },
  { href: "/agency/collections", label: "Client links" },
  { href: "/agency/connections", label: "Connections" },
  { href: "/agency/settings", label: "Settings" },
];

interface AccessRequest {
  company: string;
  status: string;
  submitted_at: string;
}

interface MeResponse {
  access: boolean;
  account: AgencyAccountView | null;
  request: AccessRequest | null;
  integrations: AgencyContextValue["integrations"];
}

function NoAccess({ suspended, request }: { suspended: boolean; request: AccessRequest | null }) {
  if (!suspended && request && request.status !== "lost") {
    const submitted = new Date(request.submitted_at).toLocaleDateString("en-US", { month: "long", day: "numeric" });
    return (
      <div className={`${panelClass} mx-auto max-w-2xl p-6 md:p-10`}>
        <p className="text-xs uppercase tracking-[0.2em] text-red-400">Request received</p>
        <h1 className="mt-3 text-2xl md:text-3xl font-semibold">We&apos;re setting up {request.company}&apos;s library</h1>
        <p className="mt-3 text-sm text-gray-400">
          You asked about the Agency Library on {submitted}. Our team reviews every request and usually replies within
          one business day.
        </p>
        <ol className="mt-6 space-y-3 text-sm">
          {[
            { done: true, text: "Request sent" },
            { done: request.status !== "new", text: "We get in touch to understand your library and your clients" },
            { done: false, text: "Your account is switched on, and we email you here" },
          ].map((step, index) => (
            <li key={step.text} className="flex items-start gap-3">
              <span
                className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] ${
                  step.done ? "border-emerald-400/60 bg-emerald-400/15 text-emerald-200" : "border-white/15 text-gray-500"
                }`}
                aria-hidden
              >
                {step.done ? "✓" : index + 1}
              </span>
              <span className={step.done ? "text-gray-200" : "text-gray-400"}>
                {step.text}
                {step.done && <span className="sr-only"> (done)</span>}
              </span>
            </li>
          ))}
        </ol>
        <p className="mt-6 text-xs text-gray-500">
          Signed in with a different email from the one on your request? Sign in with that one, or tell us at
          info@kaizora.ai.
        </p>
      </div>
    );
  }

  return (
    <div className={`${panelClass} mx-auto max-w-2xl p-6 text-center md:p-10`}>
      <p className="text-xs uppercase tracking-[0.2em] text-red-400">KAIZORA Enterprise</p>
      <h1 className="mt-3 text-2xl md:text-3xl font-semibold">
        {suspended ? "This agency account is paused" : "Your agency library isn't set up yet"}
      </h1>
      <p className="mt-3 text-sm text-gray-400">
        {suspended
          ? "Contact us to reactivate bulk import, the audit agent and auto-listing for your team."
          : "The agency library (bulk import, AI tagging and scoring, the 24/7 audit agent, auto-listing or a Private Vault, client links, MCP access and your own AI model) is available on Agency and Enterprise plans."}
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Link href="/enterprise#contact" className={primaryButtonClass}>
          Talk to us
        </Link>
        <Link href="/enterprise" className={secondaryButtonClass}>
          See what&apos;s included
        </Link>
      </div>
    </div>
  );
}

export default function AgencyLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "no-access"; suspended: boolean; request: AccessRequest | null }
    | { kind: "error"; message: string }
    | { kind: "ready"; userId: string; me: MeResponse }
  >({ kind: "loading" });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await supabase.auth.getUser();
      if (!data.user) {
        router.replace(`/login?redirectTo=${encodeURIComponent(pathname || "/agency")}`);
        return;
      }
      try {
        const me = await agencyFetch<MeResponse>("/api/agency/me");
        if (cancelled) return;
        if (!me.access || !me.account) {
          setState({ kind: "no-access", suspended: me.account?.status === "suspended", request: me.request ?? null });
        } else {
          setState({ kind: "ready", userId: data.user.id, me });
        }
      } catch (error) {
        if (!cancelled) setState({ kind: "error", message: (error as Error).message });
      }
    })();
    return () => {
      cancelled = true;
    };
    // Access is checked once per visit to the agency area, not per tab.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="relative min-h-screen overflow-x-hidden text-white">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute left-1/2 top-0 h-[420px] w-[720px] -translate-x-1/2 rounded-full bg-[#121214] blur-[140px]" />
      </div>

      <div className="relative mx-auto max-w-7xl px-3 py-4 md:px-6 md:py-8">
        {state.kind === "loading" && (
          <div className="space-y-4">
            <Skeleton className="h-10 w-64 bg-white/10" />
            <Skeleton className="h-10 w-full max-w-xl bg-white/10" />
            <Skeleton className="h-64 w-full bg-white/10" />
          </div>
        )}

        {state.kind === "error" && (
          <div className={`${panelClass} p-6 text-sm text-red-200`}>
            Couldn&apos;t load your agency account: {state.message}
          </div>
        )}

        {state.kind === "no-access" && <NoAccess suspended={state.suspended} request={state.request} />}

        {state.kind === "ready" && (
          <AgencyContext.Provider
            value={{
              account: state.me.account!,
              integrations: state.me.integrations,
              userId: state.userId,
              setAccount: (account) =>
                setState((current) =>
                  current.kind === "ready" ? { ...current, me: { ...current.me, account } } : current,
                ),
            }}
          >
            <header className="mb-4 md:mb-6">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-xs uppercase tracking-[0.2em] text-red-400">
                    {state.me.account!.tier === "enterprise" ? "Enterprise" : "Agency"}
                  </p>
                  <h1 className="mt-1 text-2xl md:text-3xl font-semibold">
                    {state.me.account!.organization_name || "Agency library"}
                  </h1>
                </div>
                {state.me.account!.vault_mode && (
                  <Link
                    href="/agency/settings#vault"
                    className="inline-flex items-center gap-2 rounded-full border border-sky-400/40 bg-sky-400/10 px-3 py-1 text-xs text-sky-100 hover:border-sky-300/60"
                    title="Nothing on this account is listed on the marketplace"
                  >
                    <span aria-hidden>🔒</span> Private Vault on
                  </Link>
                )}
              </div>
              <nav className="mt-4 flex gap-2 overflow-x-auto rounded-full border border-white/10 bg-white/[0.03] p-1.5" aria-label="Agency sections">
                {TABS.map((tab) => {
                  const active = tab.href === "/agency" ? pathname === "/agency" : pathname?.startsWith(tab.href);
                  return (
                    <Link
                      key={tab.href}
                      href={tab.href}
                      aria-current={active ? "page" : undefined}
                      className={`shrink-0 rounded-full px-4 py-1.5 text-sm transition-colors ${
                        active ? "bg-red-500 text-white" : "text-gray-400 hover:bg-white/5 hover:text-white"
                      }`}
                    >
                      {tab.label}
                    </Link>
                  );
                })}
              </nav>
            </header>
            {children}
          </AgencyContext.Provider>
        )}
      </div>
    </div>
  );
}
