"use client";

import { useEffect, useId, useState } from "react";
import { trackEvent } from "@/lib/analytics/track";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Session } from "@supabase/supabase-js";
import { Gift, Loader2, X } from "lucide-react";
import { supabase } from "@/lib/supabaseClient";
import { finishSignIn } from "@/lib/finishSignIn";
import { clearPending, pendingDestination, readPending } from "@/lib/landingPending";
import PasswordInput from "./PasswordInput";
import { AppleButton, AuthDivider, AuthError, AuthNotice, GoogleButton, authInputClass, authLabelClass, authSubmitClass } from "./AuthBits";
import { useWelcomeCredits } from "./useWelcomeCredits";

/** Opens the sign-in / sign-up pop-up from anywhere on the page. */
export const OPEN_AUTH_EVENT = "kaizora-auth-open";

export type AuthAsk = {
  mode?: "signup" | "signin";
  /** Why it opened, in a few words ("Sign up to generate"). */
  title?: string;
  reason?: string;
};

/**
 * Asks the visitor to sign in or sign up (Charles 2026-11-21: "the prompt box. With the sign in /sign up
 * pop up when you click generate"). Whatever they started is saved by the caller first
 * (lib/landingPending.ts), and carried out once they are in.
 */
export function openAuth(ask: AuthAsk = {}) {
  window.dispatchEvent(new CustomEvent<AuthAsk>(OPEN_AUTH_EVENT, { detail: ask }));
}

const MIN_AGE = 18;
function ageFrom(dob: string): number | null {
  const birth = new Date(dob);
  if (!dob || Number.isNaN(birth.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - birth.getFullYear();
  const m = today.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) age--;
  return age;
}
const maxDob = () => {
  const d = new Date();
  d.setFullYear(d.getFullYear() - MIN_AGE);
  return d.toISOString().split("T")[0];
};

type Mode = "signup" | "signin" | "reset" | "check";

/** Mounted once in the root layout; shows nothing until something asks. */
export default function AuthModalHost() {
  const router = useRouter();
  const ids = useId();
  const welcome = useWelcomeCredits();
  const [ask, setAsk] = useState<AuthAsk | null>(null);
  const [mode, setMode] = useState<Mode>("signup");
  const [busy, setBusy] = useState<null | "form" | "google" | "apple">(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [dob, setDob] = useState("");
  const [terms, setTerms] = useState(false);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const next = (e as CustomEvent<AuthAsk>).detail ?? {};
      setAsk(next);
      setMode(next.mode ?? "signup");
      setError("");
      setNotice("");
      setBusy(null);
    };
    window.addEventListener(OPEN_AUTH_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_AUTH_EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (!ask) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) setAsk(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [ask, busy]);

  if (!ask || typeof document === "undefined") return null;

  const close = () => {
    if (!busy) setAsk(null);
  };
  const switchTo = (m: Mode) => {
    setMode(m);
    setError("");
    setNotice("");
  };

  /** Signed in: the same checks as the login page, then on to what the visitor started. */
  async function carryOn(session: Session) {
    const outcome = await finishSignIn(session);
    if ("error" in outcome) {
      setError(outcome.error);
      setBusy(null);
      return;
    }
    setAsk(null);
    setBusy(null);
    if (outcome.go) {
      router.push(outcome.go);
      return;
    }
    const pending = readPending(window.localStorage);
    const go = pendingDestination(pending);
    // A prompt or the elements are picked up by the studio; a page is simply opened.
    if (pending && !pending.text && !pending.library) clearPending(window.localStorage);
    if (go) router.push(go);
    else router.refresh();
  }

  async function signIn() {
    setError("");
    if (!email.trim() || !password) {
      setError("Enter your email and password.");
      return;
    }
    setBusy("form");
    const { data, error: err } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (err || !data.session) {
      setError(err?.message || "Could not sign in. Please try again.");
      setBusy(null);
      return;
    }
    await carryOn(data.session);
  }

  async function signUp() {
    setError("");
    const age = ageFrom(dob);
    if (!name.trim()) return setError("Name is required");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError("Please enter a valid email");
    if (password.length < 6) return setError("Password must be at least 6 characters");
    if (!dob || age === null) return setError("Date of birth is required");
    if (age < MIN_AGE) return setError(`You must be at least ${MIN_AGE} years old to create an account`);
    if (!terms) return setError("You must agree to the Terms & Conditions to continue");
    setBusy("form");
    const { data, error: err } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      // The confirmation link comes back through /callback, which makes the profile (it signs the account in,
      // so it never reaches the sign-in that used to make it: lib/profileRules.ts).
      options: { data: { full_name: name.trim(), date_of_birth: dob }, emailRedirectTo: `${window.location.origin}/callback` },
    });
    if (err || !data.user) {
      setError(err?.message || "Signup failed. Please try again.");
      setBusy(null);
      return;
    }
    if (data.user.identities && data.user.identities.length === 0) {
      setError("This email is already registered. Please sign in instead.");
      setBusy(null);
      return;
    }
    trackEvent("signup", "email");
    // No email to confirm on this project: in at once.
    if (data.session) return carryOn(data.session);
    setBusy(null);
    switchTo("check");
  }

  async function sendReset() {
    setError("");
    if (!email.trim()) return setError("Enter your email.");
    setBusy("form");
    const { error: err } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${window.location.origin}/reset-password` });
    setBusy(null);
    if (err) setError(err.message);
    else setNotice("A reset link has been sent to your email.");
  }

  async function oauth(provider: "google" | "apple") {
    setBusy(provider);
    // Back through /callback to the landing page, which carries on with what was started.
    const { error: err } = await supabase.auth.signInWithOAuth({ provider, options: { redirectTo: `${window.location.origin}/callback` } });
    if (err) {
      setError(err.message);
      setBusy(null);
    }
  }

  const titleId = `${ids}-title`;
  const title =
    mode === "signin" ? "Welcome back" : mode === "reset" ? "Reset your password" : mode === "check" ? "Check your email" : ask.title || "Create your free account";

  return createPortal(
    <div className="fixed inset-0 z-[80] grid place-items-center bg-black/75 backdrop-blur-sm p-4" onClick={close}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        data-lenis-prevent
        className="kz-rise relative w-full max-w-[440px] max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl border border-white/10 bg-[#1b1b21] p-6 sm:p-7 shadow-[0_30px_80px_rgba(0,0,0,0.6)]"
      >
        <button
          type="button"
          onClick={close}
          aria-label="Close"
          className="absolute right-3 top-3 grid place-items-center w-8 h-8 rounded-lg text-gray-400 hover:text-white hover:bg-white/[0.06] transition-colors"
        >
          <X className="w-4 h-4" aria-hidden />
        </button>

        <div className="mb-5 flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="" className="w-9 h-9 object-contain" />
          <div>
            <h2 id={titleId} className="text-[18px] font-semibold tracking-tight text-white">{title}</h2>
            {mode !== "check" && ask.reason && <p className="mt-0.5 text-[13px] leading-snug text-gray-400">{ask.reason}</p>}
          </div>
        </div>

        {error && <AuthError>{error}</AuthError>}
        {notice && <AuthNotice>{notice}</AuthNotice>}

        {mode === "check" ? (
          <div className="space-y-4">
            <p className="text-sm leading-relaxed text-gray-300">
              We sent a link to <span className="text-white">{email.trim()}</span>. Open it to confirm your account and you&apos;re signed in. Whatever you started here is
              saved in this browser and picks up where you left off.
            </p>
            <button type="button" onClick={() => switchTo("signin")} className={authSubmitClass}>
              I&apos;ve confirmed it, sign in
            </button>
          </div>
        ) : mode === "reset" ? (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void sendReset();
            }}
          >
            <div>
              <label htmlFor={`${ids}-reset`} className={authLabelClass}>Email</label>
              <input id={`${ids}-reset`} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className={authInputClass} placeholder="you@example.com" />
            </div>
            <button type="submit" disabled={busy !== null} className={authSubmitClass}>
              {busy === "form" && <Loader2 className="w-4 h-4 animate-spin" />}
              Send reset link
            </button>
            <button type="button" onClick={() => switchTo("signin")} className="w-full text-sm text-zinc-400 hover:text-white transition">
              Back to sign in
            </button>
          </form>
        ) : (
          <>
            {mode === "signup" && welcome && (
              <div className="mb-5 flex items-center gap-2.5 rounded-xl border border-emerald-400/25 bg-emerald-400/10 px-4 py-3">
                <Gift className="w-4 h-4 text-emerald-400 flex-shrink-0" aria-hidden />
                <p className="text-sm text-emerald-200">
                  <span className="font-semibold">{welcome.credits.toLocaleString("en-US")} free credits</span> land in your account as soon as you sign up
                  {welcome.expiryDays ? `. Use them within ${welcome.expiryDays} days.` : "."}
                </p>
              </div>
            )}
            <div className="space-y-3">
              <GoogleButton onClick={() => void oauth("google")} loading={busy === "google"} disabled={busy !== null} />
              <AppleButton onClick={() => void oauth("apple")} loading={busy === "apple"} disabled={busy !== null} />
            </div>
            <AuthDivider />
            <form
              className="space-y-4"
              autoComplete="on"
              onSubmit={(e) => {
                e.preventDefault();
                void (mode === "signin" ? signIn() : signUp());
              }}
            >
              {mode === "signup" && (
                <div>
                  <label htmlFor={`${ids}-name`} className={authLabelClass}>Full name</label>
                  <input id={`${ids}-name`} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} className={authInputClass} placeholder="Your name" disabled={busy !== null} />
                </div>
              )}
              <div>
                <label htmlFor={`${ids}-email`} className={authLabelClass}>Email</label>
                <input id={`${ids}-email`} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className={authInputClass} placeholder="you@example.com" disabled={busy !== null} />
              </div>
              <div>
                <div className="flex items-center justify-between">
                  <label htmlFor={`${ids}-password`} className={authLabelClass}>Password</label>
                  {mode === "signin" && (
                    <button type="button" onClick={() => switchTo("reset")} className="mb-2 text-[11px] text-[#ff3344] hover:underline">
                      Forgot password?
                    </button>
                  )}
                </div>
                <PasswordInput
                  id={`${ids}-password`}
                  autoComplete={mode === "signin" ? "current-password" : "new-password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                />
              </div>
              {mode === "signup" && (
                <>
                  <div>
                    <label htmlFor={`${ids}-dob`} className={authLabelClass}>Date of birth</label>
                    <input id={`${ids}-dob`} type="date" value={dob} max={maxDob()} onChange={(e) => setDob(e.target.value)} className={`${authInputClass} [color-scheme:dark]`} disabled={busy !== null} />
                    <p className="mt-1.5 text-[11px] text-zinc-500">Must be 18 or older. It can&apos;t be changed after signup.</p>
                  </div>
                  <label className="flex items-start gap-3 text-xs leading-relaxed text-zinc-400 cursor-pointer">
                    <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} className="mt-0.5 w-4 h-4 accent-[#ff3344]" />
                    <span>
                      I agree to the{" "}
                      <Link href="/terms" target="_blank" className="text-[#ff3344] hover:underline">Terms &amp; Conditions</Link> and{" "}
                      <Link href="/privacy" target="_blank" className="text-[#ff3344] hover:underline">Privacy Policy</Link>
                    </span>
                  </label>
                </>
              )}
              <button type="submit" disabled={busy !== null} className={authSubmitClass}>
                {busy === "form" && <Loader2 className="w-4 h-4 animate-spin" />}
                {mode === "signin" ? "Sign in" : "Create account"}
              </button>
            </form>
            <p className="mt-5 text-center text-sm text-zinc-400">
              {mode === "signin" ? (
                <>
                  New to Kaizora?{" "}
                  <button type="button" onClick={() => switchTo("signup")} className="text-[#ff3344] font-medium hover:underline">Create an account</button>
                </>
              ) : (
                <>
                  Already have an account?{" "}
                  <button type="button" onClick={() => switchTo("signin")} className="text-[#ff3344] font-medium hover:underline">Sign in</button>
                </>
              )}
            </p>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
