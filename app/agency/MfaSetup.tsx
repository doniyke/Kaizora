"use client";

// Two-step sign-in with an authenticator app (Supabase Auth TOTP). Verifying a code raises this session to
// "aal2", which a workspace that requires two-step sign-in checks on every request.

import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabaseClient";
import { inputClass, Notice, primaryButtonClass, secondaryButtonClass } from "./ui";

interface Factor {
  id: string;
  friendly_name?: string;
  status: string;
  created_at?: string;
}

export function useMfaFactors() {
  const [factors, setFactors] = useState<Factor[] | null>(null);
  const [level, setLevel] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let cancelled = false;
    Promise.all([supabase.auth.mfa.listFactors(), supabase.auth.mfa.getAuthenticatorAssuranceLevel()]).then(([list, aal]) => {
      if (cancelled) return;
      setFactors(((list.data?.all ?? []) as Factor[]).filter((f) => (f as { factor_type?: string }).factor_type !== "phone"));
      setLevel(aal.data?.currentLevel ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [version]);
  return { factors, level, refresh: () => setVersion((v) => v + 1) };
}

/** Verify a code from an authenticator app already set up. */
export function MfaVerify({ factorId, onVerified }: { factorId: string; onVerified: () => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: code.replace(/\s/g, "") });
    setBusy(false);
    if (verifyError) return setError("That code didn't work. Check your authenticator app and try the newest code.");
    onVerified();
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
      <label className="block text-[12px] text-gray-400">
        6-digit code
        <input
          autoFocus
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={8}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          className={`${inputClass} mt-1 w-40 tracking-[0.3em]`}
        />
      </label>
      <button type="submit" disabled={busy || code.replace(/\s/g, "").length < 6} className={primaryButtonClass}>
        {busy ? "Checking…" : "Verify"}
      </button>
      {error && (
        <div className="w-full">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
    </form>
  );
}

/** Set up an authenticator app: scan the code, then enter one code to confirm. */
export function MfaEnroll({ onDone }: { onDone: () => void }) {
  const [factor, setFactor] = useState<{ id: string; qr: string; secret: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const start = async () => {
    setBusy(true);
    setError(null);
    // An earlier set-up left unfinished would block a new one.
    const { data: list } = await supabase.auth.mfa.listFactors();
    for (const f of (list?.all ?? []) as Factor[]) {
      if (f.status !== "verified") await supabase.auth.mfa.unenroll({ factorId: f.id });
    }
    const { data, error: enrollError } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: `Authenticator ${new Date().toISOString().slice(0, 10)}` });
    setBusy(false);
    if (enrollError || !data) return setError(enrollError?.message ?? "Two-step sign-in couldn't start. Try again.");
    setFactor({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
  };

  if (!factor) {
    return (
      <div className="space-y-2">
        <button type="button" onClick={start} disabled={busy} className={primaryButtonClass}>
          {busy ? "Starting…" : "Set up an authenticator app"}
        </button>
        <p className="text-[12px] text-gray-400">Google Authenticator, Microsoft Authenticator, 1Password, Authy or any app that shows 6-digit codes.</p>
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start gap-4">
        {/* eslint-disable-next-line @next/next/no-img-element -- an SVG data URL made by Supabase Auth */}
        <img src={factor.qr} alt="QR code for your authenticator app" className="h-40 w-40 rounded-xl bg-white p-2" />
        <div className="min-w-0 flex-1 space-y-2 text-[13px] text-gray-300">
          <p>1. Scan this code with your authenticator app.</p>
          <p className="text-[12px] text-gray-400">
            Can&apos;t scan? Enter this key instead: <code className="break-all rounded bg-white/[0.06] px-1.5 py-0.5 text-gray-200">{factor.secret}</code>
          </p>
          <p>2. Enter the 6-digit code it shows.</p>
        </div>
      </div>
      <MfaVerify factorId={factor.id} onVerified={onDone} />
      <button type="button" onClick={() => setFactor(null)} className={secondaryButtonClass}>
        Cancel
      </button>
    </div>
  );
}
