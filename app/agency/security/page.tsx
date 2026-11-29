"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { KeyRound, Link2, Lock, ScrollText, ShieldCheck, Users } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/lib/supabaseClient";
import { agencyFetch, postJson } from "@/lib/agency/client";
import { useAgency } from "../context";
import { MfaEnroll, MfaVerify, useMfaFactors } from "../MfaSetup";
import { inputClass, Notice, Panel, primaryButtonClass, relativeTime, secondaryButtonClass } from "../ui";

interface SecurityView {
  policies: { require_mfa: boolean; sso_required: boolean; invite_domains: string[] };
  sso: { status: "requested" | "active" | "disabled"; metadata_url: string | null; jit_role: string | null; domains: string[]; activated_at: string | null } | null;
  session: { aal: string | null; methods: string[] };
  summary: {
    api_keys: { live: number; client_limited: number; never_used: number; last_used_at: string | null };
    links: { live: number; with_password: number; with_expiry: number; downloads: number };
    model: { provider: string; model: string } | null;
  };
  members: number;
  role: string;
}

function Toggle({ on, disabled, onChange, label }: { on: boolean; disabled?: boolean; onChange: (next: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-40 ${on ? "bg-emerald-500" : "bg-white/15"}`}
    >
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${on ? "left-[22px]" : "left-0.5"}`} />
    </button>
  );
}

function YourTwoStep({ onChange }: { onChange: () => void }) {
  const { factors, level, refresh } = useMfaFactors();
  const [adding, setAdding] = useState(false);
  const verified = (factors ?? []).filter((f) => f.status === "verified");
  if (factors === null) return <Skeleton className="h-10 w-64 bg-white/10" />;
  return (
    <div className="space-y-3">
      {verified.length > 0 ? (
        <div className="flex flex-wrap items-center gap-3 text-[13px]">
          <span className="inline-flex items-center gap-1.5 text-emerald-300">
            <ShieldCheck className="h-4 w-4" aria-hidden /> On for your account
          </span>
          <span className="text-gray-400">{level === "aal2" ? "This session is verified." : "Verify this session to turn on workspace-wide rules."}</span>
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={async () => {
              if (!window.confirm("Turn off two-step sign-in for your account?")) return;
              for (const f of verified) await supabase.auth.mfa.unenroll({ factorId: f.id });
              refresh();
              onChange();
            }}
          >
            Turn off
          </button>
        </div>
      ) : (
        <p className="text-[13px] text-gray-400">Not set up for your account.</p>
      )}
      {verified.length > 0 && level !== "aal2" && (
        <MfaVerify
          factorId={verified[0].id}
          onVerified={() => {
            refresh();
            onChange();
          }}
        />
      )}
      {verified.length === 0 &&
        (adding ? (
          <MfaEnroll
            onDone={() => {
              setAdding(false);
              refresh();
              onChange();
            }}
          />
        ) : (
          <button type="button" onClick={() => setAdding(true)} className={primaryButtonClass}>
            Set up two-step sign-in
          </button>
        ))}
    </div>
  );
}

function SsoForm({ sso, onSaved }: { sso: SecurityView["sso"]; onSaved: (message: string) => void }) {
  const [domains, setDomains] = useState((sso?.domains ?? []).join(", "));
  const [metadata, setMetadata] = useState(sso?.metadata_url ?? "");
  const [jit, setJit] = useState(sso?.jit_role ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await postJson<{ status: string }>(
        "/api/agency/security/sso",
        { domains: domains.split(/[\s,]+/), metadata_url: metadata, jit_role: jit || null },
        "PUT",
      );
      onSaved(result.status === "active" ? "Saved." : "Sent to KAIZORA. We set it up with your identity provider and tell you when it's active.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="grid gap-3 md:grid-cols-2">
        <label className="block text-[12px] text-gray-400">
          Your company&apos;s email domains
          <input value={domains} onChange={(e) => setDomains(e.target.value)} className={`${inputClass} mt-1`} placeholder="studio.com, studio.co.uk" required />
        </label>
        <label className="block text-[12px] text-gray-400">
          SAML metadata URL from your identity provider
          <input value={metadata} onChange={(e) => setMetadata(e.target.value)} className={`${inputClass} mt-1`} placeholder="https://login.microsoftonline.com/…/federationmetadata.xml" required />
        </label>
      </div>
      <label className="block text-[12px] text-gray-400">
        People from these domains who sign in with SSO
        <select value={jit} onChange={(e) => setJit(e.target.value)} className={`${inputClass} mt-1 max-w-sm`}>
          <option value="">need an invite first</option>
          <option value="viewer">join as Viewers</option>
          <option value="reviewer">join as Reviewers</option>
          <option value="producer">join as Producers</option>
        </select>
      </label>
      <p className="text-[12px] text-gray-400">Works with Okta, Microsoft Entra ID, Google Workspace and any SAML 2.0 provider. Your IT team adds KAIZORA as an app and gives you the metadata URL.</p>
      {error && <Notice tone="error">{error}</Notice>}
      <button type="submit" disabled={busy} className={primaryButtonClass}>
        {busy ? "Sending…" : sso ? "Update company sign-in" : "Ask for company sign-in"}
      </button>
    </form>
  );
}

export default function SecurityPage() {
  const { actor, account, setAccount } = useAgency();
  const [view, setView] = useState<SecurityView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [domains, setDomains] = useState("");
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const admin = actor.role === "owner" || actor.role === "admin";

  useEffect(() => {
    let cancelled = false;
    // A fresh token, so the session's level shows right after verifying.
    supabase.auth.refreshSession().finally(() =>
      agencyFetch<SecurityView>("/api/agency/security")
        .then((data) => {
          if (cancelled) return;
          setView(data);
          setDomains(data.policies.invite_domains.join(", "));
        })
        .catch((err: Error) => !cancelled && setError(err.message)),
    );
    return () => {
      cancelled = true;
    };
  }, [version]);

  const setPolicy = async (body: Record<string, unknown>, message: string) => {
    setNotice(null);
    try {
      await postJson("/api/agency/security", body, "PATCH");
      setNotice({ tone: "success", text: message });
      setAccount({ ...account, ...body });
      refresh();
    } catch (err) {
      setNotice({ tone: "error", text: (err as Error).message });
    }
  };

  if (error && !view) return <Notice tone="error">{error}</Notice>;
  if (!view) return <Skeleton className="h-96 w-full bg-white/10" />;
  const s = view.summary;

  return (
    <div className="space-y-4 md:space-y-6">
      <section className="rounded-2xl border border-white/[0.06] bg-[#121214] p-5 md:p-6">
        <p className="flex items-center gap-2 text-[12px] uppercase tracking-[0.2em] text-emerald-300">
          <ShieldCheck className="h-4 w-4" aria-hidden /> Security
        </p>
        <h2 className="mt-2 text-2xl font-semibold text-white">How this workspace is protected</h2>
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { icon: <ShieldCheck className="h-4 w-4" />, label: "Two-step sign-in", value: view.policies.require_mfa ? "Required for everyone" : "Optional", href: "#two-step" },
            { icon: <Users className="h-4 w-4" />, label: "Company sign-in", value: view.sso?.status === "active" ? (view.policies.sso_required ? "Required" : "Active") : view.sso?.status === "requested" ? "Being set up" : "Not set up", href: "#sso" },
            { icon: <KeyRound className="h-4 w-4" />, label: "API keys", value: `${s.api_keys.live} live · ${s.api_keys.client_limited} client-limited`, href: "/connections#api" },
            { icon: <Link2 className="h-4 w-4" />, label: "Client links", value: `${s.links.live} live · ${s.links.with_password} with a password`, href: "/agency/collections" },
          ].map((item) => (
            <Link key={item.label} href={item.href} className="rounded-xl border border-white/[0.06] bg-[#0d0d0f] p-4 transition-colors hover:border-white/20">
              <p className="flex items-center gap-2 text-[12px] uppercase tracking-wider text-gray-400">
                <span className="text-gray-300" aria-hidden>
                  {item.icon}
                </span>
                {item.label}
              </p>
              <p className="mt-2 text-[14px] font-semibold text-white">{item.value}</p>
            </Link>
          ))}
        </div>
      </section>

      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}

      <div id="two-step" className="scroll-mt-24">
        <Panel title="Two-step sign-in" description="A code from an authenticator app on top of the password, so a leaked password alone can't open the workspace.">
          <YourTwoStep onChange={refresh} />
          {admin && (
            <div className="mt-5 flex flex-wrap items-start gap-3 border-t border-white/[0.06] pt-4">
              <Toggle
                on={view.policies.require_mfa}
                label="Require two-step sign-in for everyone"
                onChange={(next) => setPolicy({ require_mfa: next }, next ? "Everyone now verifies with an authenticator app." : "Two-step sign-in is optional again.")}
              />
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-medium text-white">Require it for everyone in the workspace</p>
                <p className="text-[12px] text-gray-400">
                  Teammates are asked to set it up the next time they open the workspace, the Studio or Campaigns. Set it up and verify it yourself first.
                  {view.session.aal !== "aal2" && " This session isn't verified yet."}
                </p>
              </div>
            </div>
          )}
        </Panel>
      </div>

      <div id="sso" className="scroll-mt-24">
        <Panel
          title="Company sign-in (SSO)"
          description={
            view.sso?.status === "active"
              ? `Active for ${view.sso.domains.join(", ")} since ${view.sso.activated_at ? new Date(view.sso.activated_at).toLocaleDateString("en-US", { month: "long", day: "numeric" }) : "setup"}.`
              : view.sso?.status === "requested"
                ? `Requested for ${view.sso.domains.join(", ")}. KAIZORA is setting it up with your identity provider.`
                : "Your team signs in with your identity provider, and someone IT switches off can't sign in again."
          }
        >
          {admin ? <SsoForm sso={view.sso} onSaved={(message) => { setNotice({ tone: "success", text: message }); refresh(); }} /> : <p className="text-[13px] text-gray-400">Admins set this up.</p>}
          {admin && view.sso?.status === "active" && (
            <div className="mt-5 flex flex-wrap items-start gap-3 border-t border-white/[0.06] pt-4">
              <Toggle
                on={view.policies.sso_required}
                label="Require company sign-in for teammates"
                onChange={(next) => setPolicy({ sso_required: next }, next ? "Teammates now sign in with SSO." : "Teammates can use their passwords again.")}
              />
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-medium text-white">Require it for teammates</p>
                <p className="text-[12px] text-gray-400">The owner keeps their own sign-in as a way in if the identity provider is down.</p>
              </div>
            </div>
          )}
        </Panel>
      </div>

      <Panel title="Who can be invited" description="Limit invites to your company's own email domains. Leave empty to allow any address.">
        {admin ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setPolicy({ invite_domains: domains.split(/[\s,]+/) }, "Saved.");
            }}
            className="flex flex-wrap items-end gap-2"
          >
            <label className="block min-w-[260px] flex-1 text-[12px] text-gray-400">
              Allowed domains
              <input value={domains} onChange={(e) => setDomains(e.target.value)} className={`${inputClass} mt-1`} placeholder="studio.com" />
            </label>
            <button type="submit" className={secondaryButtonClass}>
              Save
            </button>
          </form>
        ) : (
          <p className="text-[13px] text-gray-400">{view.policies.invite_domains.length ? view.policies.invite_domains.join(", ") : "Any address."}</p>
        )}
      </Panel>

      <Panel title="Your sessions" description="Signed in on a shared or lost device? Sign out of KAIZORA everywhere, this browser included.">
        <button
          type="button"
          className={secondaryButtonClass}
          onClick={async () => {
            if (!window.confirm("Sign out on every device?")) return;
            await supabase.auth.signOut({ scope: "global" });
            // A full page load after signing out, so nothing of the old session stays in memory.
            // eslint-disable-next-line @next/next/no-location-assign-relative-destination
            window.location.href = "/login";
          }}
        >
          Sign out everywhere
        </button>
      </Panel>

      <Panel title="How your data is protected">
        <ul className="grid gap-3 text-[13px] text-gray-300 md:grid-cols-2">
          {[
            "Files are kept in private storage. Every file opens through a signed link that expires.",
            "Nothing is listed on the marketplace unless you list it or turn on auto-list. Private Vault keeps everything off it.",
            "API keys are stored only as a hash and shown once. Each key has scopes and can be limited to some clients.",
            "Client links can have a password and an expiry, and every view and download is logged.",
            "Storage tokens and your own AI model's key are encrypted at rest.",
            `Every change in the workspace is in the activity log, which can't be edited or deleted.${s.model ? ` Your files are analyzed by your own ${s.model.provider} model.` : ""}`,
          ].map((line) => (
            <li key={line} className="flex gap-2">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" aria-hidden />
              {line}
            </li>
          ))}
        </ul>
        {admin && (
          <Link href="/agency/activity" className={`${secondaryButtonClass} mt-4`}>
            <ScrollText className="h-4 w-4" aria-hidden /> Open the activity log
          </Link>
        )}
        <p className="mt-3 text-[12px] text-gray-400">
          {view.members} teammates · keys last used {relativeTime(s.api_keys.last_used_at)}
        </p>
      </Panel>
    </div>
  );
}
