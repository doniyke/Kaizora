"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Lock, ShieldCheck } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/lib/supabaseClient";
import { agencyFetch, postJson } from "@/lib/agency/client";
import { activeWorkspace, setActiveWorkspace } from "@/lib/enterprise/workspaceClient";
import { ROLE_LABELS } from "@/lib/enterprise/teamRules";
import { AgencyContext, type AgencyAccountView, type AgencyActorView, type AgencyContextValue, type WorkspaceOption } from "./context";
import { MfaEnroll, MfaVerify, useMfaFactors } from "./MfaSetup";
import { Notice, panelClass, primaryButtonClass, secondaryButtonClass } from "./ui";

interface AccessRequest {
  company: string;
  status: string;
  submitted_at: string;
}

interface Invite {
  id: string;
  owner_id: string;
  organization: string;
  role: keyof typeof ROLE_LABELS;
  expires_at: string;
}

interface MeResponse {
  access: boolean;
  account: AgencyAccountView | null;
  actor: AgencyActorView | null;
  policy: { code: "MFA_REQUIRED" | "SSO_REQUIRED"; message: string } | null;
  refused: { code: string; message: string } | null;
  workspaces: WorkspaceOption[];
  invites: Invite[];
  request: AccessRequest | null;
  integrations: AgencyContextValue["integrations"];
}

function NoAccess({ suspended, request }: { suspended: boolean; request: AccessRequest | null }) {
  if (!suspended && request && request.status !== "lost") {
    const submitted = new Date(request.submitted_at).toLocaleDateString("en-US", { month: "long", day: "numeric" });
    return (
      <div className={`${panelClass} mx-auto max-w-2xl p-6 md:p-10`}>
        <p className="text-xs uppercase tracking-[0.2em] text-red-400">Request received</p>
        <h1 className="mt-3 text-2xl md:text-3xl font-semibold">We&apos;re setting up {request.company}&apos;s workspace</h1>
        <p className="mt-3 text-sm text-gray-400">
          You asked about KAIZORA Enterprise on {submitted}. Our team reviews every request and usually replies within one business day.
        </p>
        <ol className="mt-6 space-y-3 text-sm">
          {[
            { done: true, text: "Request sent" },
            { done: request.status !== "new", text: "We get in touch to understand your library and your clients" },
            { done: false, text: "Your workspace is switched on, and we email you here" },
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
        <p className="mt-6 text-xs text-gray-400">
          Signed in with a different email from the one on your request? Sign in with that one, or tell us at info@kaizora.ai.
        </p>
      </div>
    );
  }

  return (
    <div className={`${panelClass} mx-auto max-w-2xl p-6 text-center md:p-10`}>
      <p className="text-xs uppercase tracking-[0.2em] text-red-400">KAIZORA Enterprise</p>
      <h1 className="mt-3 text-2xl md:text-3xl font-semibold">{suspended ? "This workspace is paused" : "Your Enterprise workspace isn't set up yet"}</h1>
      <p className="mt-3 text-sm text-gray-400">
        {suspended
          ? "Contact us to reactivate imports, the agents and your team's access."
          : "One workspace for every client: the library with AI tagging, scoring and 24/7 audit, the Remix Studio, Campaigns, approvals, client links, your team with roles, and security your IT team can sign off on. Joining a team? Ask its admin to invite this email address."}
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

function Invites({ invites, onAccepted }: { invites: Invite[]; onAccepted: (ownerId: string, name: string, role: string) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const accept = async (invite: Invite) => {
    setBusy(invite.id);
    setError(null);
    try {
      const result = await postJson<{ owner_id: string; organization: string; role: string }>("/api/agency/invites/accept", { id: invite.id });
      onAccepted(result.owner_id, result.organization, result.role);
    } catch (err) {
      setError((err as Error).message);
      setBusy(null);
    }
  };
  return (
    <div className={`${panelClass} mx-auto max-w-2xl p-6 md:p-8`}>
      <p className="text-xs uppercase tracking-[0.2em] text-red-400">You&apos;re invited</p>
      <h1 className="mt-3 text-2xl font-semibold">Join your team on KAIZORA Enterprise</h1>
      <ul className="mt-5 space-y-3">
        {invites.map((invite) => (
          <li key={invite.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-white/[0.08] bg-[#0d0d0f] p-4">
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-medium text-white">{invite.organization}</span>
              <span className="block text-[12px] text-gray-400">
                as {ROLE_LABELS[invite.role] ?? invite.role} · open until{" "}
                {new Date(invite.expires_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
              </span>
            </span>
            <button type="button" onClick={() => accept(invite)} disabled={busy !== null} className={primaryButtonClass}>
              {busy === invite.id ? "Joining…" : "Accept and join"}
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <div className="mt-3">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
    </div>
  );
}

/** The workspace asks for two-step sign-in (verify, or set it up) or for company sign-in. */
function PolicyGate({ policy, onPassed }: { policy: NonNullable<MeResponse["policy"]>; onPassed: () => void }) {
  const { factors, refresh } = useMfaFactors();
  const verified = (factors ?? []).find((f) => f.status === "verified");
  if (policy.code === "SSO_REQUIRED") {
    return (
      <div className={`${panelClass} mx-auto max-w-xl p-6 md:p-8`}>
        <p className="flex items-center gap-2 text-xs uppercase tracking-[0.2em] text-emerald-300">
          <ShieldCheck className="h-4 w-4" aria-hidden /> Company sign-in
        </p>
        <h1 className="mt-3 text-2xl font-semibold">Sign in with your company</h1>
        <p className="mt-3 text-sm text-gray-400">{policy.message}</p>
        <button
          type="button"
          onClick={async () => {
            await supabase.auth.signOut();
            // A full page load after signing out, so nothing of the old session stays in memory.
            // eslint-disable-next-line @next/next/no-location-assign-relative-destination
            window.location.href = "/login?sso=1&redirectTo=/agency";
          }}
          className={`${primaryButtonClass} mt-5`}
        >
          Sign out and use company sign-in
        </button>
      </div>
    );
  }
  return (
    <div className={`${panelClass} mx-auto max-w-xl p-6 md:p-8`}>
      <p className="flex items-center gap-2 text-xs uppercase tracking-[0.2em] text-emerald-300">
        <ShieldCheck className="h-4 w-4" aria-hidden /> Two-step sign-in
      </p>
      <h1 className="mt-3 text-2xl font-semibold">{verified ? "Enter your code" : "Set up two-step sign-in"}</h1>
      <p className="mt-3 text-sm text-gray-400">{policy.message}</p>
      <div className="mt-5">
        {factors === null ? (
          <Skeleton className="h-10 w-48 bg-white/10" />
        ) : verified ? (
          <MfaVerify factorId={verified.id} onVerified={onPassed} />
        ) : (
          <MfaEnroll
            onDone={() => {
              refresh();
              onPassed();
            }}
          />
        )}
      </div>
    </div>
  );
}

export default function AgencyLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "blocked"; me: MeResponse }
    | { kind: "error"; message: string }
    | { kind: "ready"; me: MeResponse }
  >({ kind: "loading" });
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await supabase.auth.getUser();
      if (!data.user) {
        router.replace(`/login?redirectTo=${encodeURIComponent(pathname || "/agency")}`);
        return;
      }
      try {
        let me = await agencyFetch<MeResponse>("/api/agency/me");
        // The saved workspace isn't open to this person any more: back to their own (or first).
        if (me.refused && activeWorkspace()) {
          setActiveWorkspace(null);
          me = await agencyFetch<MeResponse>("/api/agency/me");
        }
        if (cancelled) return;
        if (me.access && me.actor && me.account) {
          const current = activeWorkspace();
          const next = {
            ownerId: me.actor.owner_id,
            name: me.account.organization_name || "Enterprise workspace",
            role: me.actor.role,
            limited: Boolean(me.actor.client_names),
          };
          if (
            !current ||
            current.ownerId !== next.ownerId ||
            current.role !== next.role ||
            Boolean(current.limited) !== next.limited ||
            current.name !== next.name
          ) {
            setActiveWorkspace(next);
          }
          setState({ kind: "ready", me });
        } else {
          setState({ kind: "blocked", me });
        }
      } catch (error) {
        if (!cancelled) setState({ kind: "error", message: (error as Error).message });
      }
    })();
    return () => {
      cancelled = true;
    };
    // Checked once per visit to the workspace (and after switching or joining), not per page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  const switchTo = (workspace: WorkspaceOption) => {
    setActiveWorkspace({ ownerId: workspace.owner_id, name: workspace.name, role: workspace.role });
    setState({ kind: "loading" });
    router.push("/agency");
    reload();
  };

  return (
    <div className="relative min-h-screen overflow-x-hidden text-white">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute left-1/2 top-0 h-[420px] w-[720px] -translate-x-1/2 rounded-full bg-[#121214] blur-[140px]" />
      </div>

      <div className="relative mx-auto max-w-7xl px-3 py-4 md:px-6 md:py-8">
        {state.kind === "loading" && (
          <div className="space-y-4">
            <Skeleton className="h-10 w-64 bg-white/10" />
            <Skeleton className="h-64 w-full bg-white/10" />
          </div>
        )}

        {state.kind === "error" && <div className={`${panelClass} p-6 text-sm text-red-200`}>Couldn&apos;t load your workspace: {state.message}</div>}

        {state.kind === "blocked" &&
          (state.me.policy ? (
            <PolicyGate policy={state.me.policy} onPassed={reload} />
          ) : state.me.invites.length > 0 ? (
            <Invites
              invites={state.me.invites}
              onAccepted={(ownerId, name, role) => {
                setActiveWorkspace({ ownerId, name, role });
                reload();
              }}
            />
          ) : (
            <NoAccess suspended={state.me.account?.status === "suspended"} request={state.me.request} />
          ))}

        {state.kind === "ready" && (
          <AgencyContext.Provider
            value={{
              account: state.me.account!,
              integrations: state.me.integrations,
              userId: state.me.actor!.owner_id,
              actor: state.me.actor!,
              workspaces: state.me.workspaces,
              setAccount: (account) =>
                setState((current) => (current.kind === "ready" ? { ...current, me: { ...current.me, account } } : current)),
            }}
          >
            <header className="mb-4 md:mb-6">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs uppercase tracking-[0.2em] text-red-400">
                    {state.me.account!.tier === "enterprise" ? "Enterprise" : "Agency"} · {ROLE_LABELS[state.me.actor!.role]}
                    {state.me.actor!.client_names ? ` · ${state.me.actor!.client_names.join(", ")}` : ""}
                  </p>
                  <h1 className="mt-1 truncate text-2xl md:text-3xl font-semibold">{state.me.account!.organization_name || "Enterprise workspace"}</h1>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {state.me.account!.require_mfa && (
                    <span
                      className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-3 py-1 text-xs text-emerald-100"
                      title="Everyone signs in with two steps"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> Two-step sign-in required
                    </span>
                  )}
                  {state.me.account!.vault_mode && (
                    <Link
                      href="/agency/settings#vault"
                      className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/40 bg-sky-400/10 px-3 py-1 text-xs text-sky-100 hover:border-sky-300/60"
                      title="Nothing on this account is listed on the marketplace"
                    >
                      <Lock className="h-3.5 w-3.5" aria-hidden /> Private Vault on
                    </Link>
                  )}
                  {state.me.workspaces.length > 1 && (
                    <label className="flex items-center gap-2 text-xs text-gray-400">
                      Workspace
                      <select
                        value={state.me.actor!.owner_id}
                        onChange={(e) => {
                          const next = state.me.workspaces.find((w) => w.owner_id === e.target.value);
                          if (next) switchTo(next);
                        }}
                        className="rounded-full border border-white/15 bg-[#0d0d0f] px-3 py-1.5 text-xs text-white"
                      >
                        {state.me.workspaces.map((w) => (
                          <option key={w.owner_id} value={w.owner_id}>
                            {w.name} ({ROLE_LABELS[w.role as keyof typeof ROLE_LABELS] ?? w.role})
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
              </div>
              {state.me.invites.length > 0 && (
                <div className="mt-3">
                  <Notice>
                    You&apos;re also invited to {state.me.invites.map((i) => i.organization).join(", ")}.{" "}
                    <button type="button" className="underline underline-offset-2" onClick={() => setState({ kind: "blocked", me: { ...state.me, policy: null } })}>
                      See invites
                    </button>
                  </Notice>
                </div>
              )}
            </header>
            {children}
          </AgencyContext.Provider>
        )}
      </div>
    </div>
  );
}
