"use client";

import Link from "next/link";
import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";
import { Loader2, KeyRound } from "lucide-react";
import AuthLayout from "@/app/components/kaizora/AuthLayout";
import PasswordInput from "@/app/components/kaizora/PasswordInput";
import {
  AuthError,
  AuthNotice,
  authLabelClass,
  authSubmitClass,
} from "@/app/components/kaizora/AuthBits";

export default function ResetPasswordPage() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;

    const markReady = () => {
      if (!active) return;
      setReady(true);
      setIsError(false);
      setMessage("");
    };

    const applyRecoverySessionFromUrl = async () => {
      const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
      const searchParams = new URLSearchParams(window.location.search);
      const accessToken =
        hashParams.get("access_token") || searchParams.get("access_token");
      const refreshToken =
        hashParams.get("refresh_token") || searchParams.get("refresh_token");
      const type = hashParams.get("type") || searchParams.get("type");

      if (accessToken && refreshToken) {
        const { error } = await supabase.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken,
        });

        if (error && active) {
          setIsError(true);
          setMessage(error.message);
          return;
        }

        if (type === "recovery") {
          markReady();
          window.history.replaceState({}, document.title, "/reset-password");
        }
      }
    };

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;

      if (event === "PASSWORD_RECOVERY") {
        markReady();
        return;
      }

      if (session) {
        setReady(true);
      }
    });

    const initialize = async () => {
      await applyRecoverySessionFromUrl();

      const { data } = await supabase.auth.getSession();
      if (!active) return;

      if (data.session) {
        setReady(true);
        return;
      }

      setIsError(true);
      setMessage("This password reset link is invalid or has expired. Please request a new one.");
    };

    void initialize();

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  const handleReset = async () => {
    if (!ready) {
      setIsError(true);
      setMessage("Open the reset link from your email to set a new password.");
      return;
    }

    if (password !== confirm) {
      setIsError(true);
      setMessage("Passwords do not match.");
      return;
    }

    setLoading(true);
    setMessage("");

    const { error } = await supabase.auth.updateUser({
      password,
    });

    if (error) {
      setIsError(true);
      setMessage(error.message);
    } else {
      setIsError(false);
      setMessage("Password updated successfully. You can now sign in.");
      await supabase.auth.signOut();
      window.setTimeout(() => {
        router.push("/login?reset=success");
      }, 1200);
    }

    setLoading(false);
  };

  return (
    <AuthLayout
      icon={KeyRound}
      title="Reset Password"
      subtitle="Choose a new password for your account"
      footer={
        <>
          Remembered it?{" "}
          <Link href="/login" className="text-[#ff3344] font-medium hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      {message &&
        (isError ? <AuthError>{message}</AuthError> : <AuthNotice>{message}</AuthNotice>)}

      <div className="space-y-4">
        <div>
          <label htmlFor="new-password" className={authLabelClass}>
            New Password
          </label>
          <PasswordInput
            id="new-password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
          />
        </div>

        <div>
          <label htmlFor="confirm-password" className={authLabelClass}>
            Confirm Password
          </label>
          <PasswordInput
            id="confirm-password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            placeholder="••••••••"
          />
        </div>

        <button
          onClick={handleReset}
          disabled={loading || !ready}
          className={authSubmitClass}
        >
          {loading && <Loader2 className="w-4 h-4 animate-spin" />}
          {loading ? "Updating..." : "Update Password"}
        </button>
      </div>
    </AuthLayout>
  );
}
