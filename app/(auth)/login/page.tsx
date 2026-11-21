"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { Loader2, LogIn, KeyRound } from "lucide-react";
import { setBetaEmailCookie } from "@/lib/betaAccess";
import { finishSignIn } from "@/lib/finishSignIn";
import AuthLayout from "@/app/components/kaizora/AuthLayout";
import PasswordInput from "@/app/components/kaizora/PasswordInput";
import {
  AppleButton,
  AuthDivider,
  AuthError,
  AuthNotice,
  GoogleButton,
  authInputClass,
  authLabelClass,
  authSubmitClass,
} from "@/app/components/kaizora/AuthBits";
function ForgotPasswordForm({
  setMode,
}: {
  setMode: (value: "login") => void;
}) {
  const [email, setEmail] = React.useState("");
  const [message, setMessage] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const handleReset = async () => {
    setLoading(true);
    setMessage("");

    const redirectTo = `${window.location.origin}/reset-password`;
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo,
    });

    if (error) {
      setMessage(error.message);
    } else {
      setMessage("A reset link has been sent to your email.");
    }

    setLoading(false);
  };

  return (
    <div className="space-y-5">
      {message && <AuthError>{message}</AuthError>}

      <div>
        <label htmlFor="reset-email" className={authLabelClass}>
          Email
        </label>
        <input
          id="reset-email"
          type="email"
          className={authInputClass}
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          disabled={loading}
        />
      </div>

      <button
        type="button"
        onClick={handleReset}
        disabled={loading}
        className={authSubmitClass}
      >
        {loading && <Loader2 className="w-4 h-4 animate-spin" />}
        {loading ? "Sending..." : "Send Reset Link"}
      </button>
      <button
        type="button"
        onClick={() => setMode("login")}
        className="w-full text-zinc-400 cursor-pointer hover:text-white text-sm transition"
      >
        Back to Login
      </button>
    </div>
  );
}

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [mode, setMode] = useState<"login" | "forgot">("login");
  const [rememberMe, setRememberMe] = useState(false);
  const [appleLoading, setAppleLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  React.useEffect(() => {
    let mounted = true;

    const redirectAuthenticatedUser = async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!mounted || !session) return;

      setBetaEmailCookie(session.user.email);
      router.replace("/");
      router.refresh();
    };

    void redirectAuthenticatedUser();

    const { data: authListener } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        if (!mounted || !session) return;
        setBetaEmailCookie(session.user.email);
        router.replace("/");
        router.refresh();
      },
    );

    // Pre-fill saved email if remember me was previously checked
    const savedEmail = localStorage.getItem("kz_remembered_email");
    if (savedEmail) {
      setEmail(savedEmail);
      setRememberMe(true);
    }

    // Check if redirected from ban
    const params = new URLSearchParams(window.location.search);
    if (params.get("error") === "suspended") {
      setError("Your account has been suspended. Contact support for help.");
    }
    if (params.get("error") === "session-expired") {
      setError("Your session expired. Please log in again.");
    }
    if (params.get("registered") === "true") {
      setMessage("Signup request received. Please confirm your email before logging in.");
    }
    if (params.get("reset") === "success") {
      setMessage("Your password has been updated. Please sign in with your new password.");
    }
    return () => {
      mounted = false;
      authListener.subscription.unsubscribe();
    };
  }, [router]);

  const handleLogin = async () => {
    setError("");
    setIsLoading(true);

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        setError(error.message);
      } else if (data.session) {
        // Suspended accounts, the sign-in cookie, welcome credits and the profile: shared with the
        // sign-in pop-up on the landing page (lib/finishSignIn.ts).
        const outcome = await finishSignIn(data.session);
        if ("error" in outcome) {
          setError(outcome.error);
          setIsLoading(false);
          return;
        }

        // Remember me logic
        const userEmail = data.session.user.email;
        if (rememberMe) {
          // Save email for next visit.
          localStorage.setItem("kz_remembered_email", userEmail || "");
        } else {
          localStorage.removeItem("kz_remembered_email");
        }

        if (outcome.go) {
          router.push(outcome.go);
          return;
        }

        const params = new URLSearchParams(window.location.search);

        const fromLogout = params.get("fromLogout") === "true";

        if (fromLogout) {
          router.push("/");
          return;
        }

        const redirectTo = params.get("redirectTo") || "/";
        router.push(redirectTo);

        router.refresh();
      }
    } catch (err: any) {
      setError(err.message || "An error occurred. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };
  const handleGoogleLogin = async () => {
    setGoogleLoading(true);
    await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/callback` },
    });
  };

const handleAppleLogin = async () => {
  setAppleLoading(true);
  await supabase.auth.signInWithOAuth({
    provider: "apple",
    options: { redirectTo: `${window.location.origin}/callback` },
  });
};


  if (mode === "forgot") {
    return (
      <AuthLayout
        icon={KeyRound}
        title="Reset Password"
        subtitle="We'll email you a link to set a new one"
      >
        <ForgotPasswordForm setMode={setMode} />
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      icon={LogIn}
      title="Welcome Back"
      subtitle="Log in to your Kaizora account"
      footer={
        <>
          Don&apos;t have an account?{" "}
          <Link href="/signup" className="text-[#ff3344] font-medium hover:underline">
            Sign up
          </Link>
        </>
      }
    >
      {error && <AuthError>{error}</AuthError>}
      {message && <AuthNotice>{message}</AuthNotice>}

      <div className="space-y-3">
        <GoogleButton onClick={handleGoogleLogin} loading={googleLoading} disabled={isLoading} />
        <AppleButton onClick={handleAppleLogin} loading={appleLoading} disabled={isLoading} />
      </div>

      <AuthDivider />

      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleLogin();
        }}
        autoComplete="on"
        className="space-y-4"
      >
        <div>
          <label htmlFor="email" className={authLabelClass}>
            Email
          </label>
          <input
            id="email"
            type="email"
            name="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={authInputClass}
            placeholder="you@example.com"
            disabled={isLoading}
            required
          />
        </div>

        <div>
          <label htmlFor="password" className={authLabelClass}>
            Password
          </label>
          <PasswordInput
            id="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
          />
        </div>

        <div className="flex items-center justify-between text-xs">
          <button
            type="button"
            onClick={() => setRememberMe((v) => !v)}
            className="flex items-center gap-2.5 cursor-pointer group"
          >
            <div
              className={`w-4 h-4 shrink-0 rounded border flex items-center justify-center transition-colors duration-200 ${
                rememberMe
                  ? "bg-[#ff3344] border-[#ff3344]"
                  : "bg-transparent border-white/20 group-hover:border-white/40"
              }`}
            >
              {rememberMe && (
                <svg width="10" height="8" viewBox="0 0 10 8" fill="none">
                  <path
                    d="M1 4L3.5 6.5L9 1"
                    stroke="white"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              )}
            </div>
            <span className="text-zinc-400 group-hover:text-zinc-200 transition-colors">
              Remember me
            </span>
          </button>
          <button
            type="button"
            onClick={() => setMode("forgot")}
            className="text-[#ff3344] hover:underline cursor-pointer transition-colors"
          >
            Forgot password?
          </button>
        </div>

        <button type="submit" disabled={isLoading} className={authSubmitClass}>
          {isLoading && <Loader2 className="w-4 h-4 animate-spin" />}
          {isLoading ? "Signing in..." : "Sign In"}
        </button>
      </form>
    </AuthLayout>
  );
}
