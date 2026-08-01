"use client";

import Link from "next/link";
import { useState, useEffect } from "react";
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
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const accessToken = urlParams.get("access_token");

    if (accessToken) {
      supabase.auth.setSession({
        access_token: accessToken,
        refresh_token: urlParams.get("refresh_token") || "",
      });
    }
  }, []);

  const handleReset = async () => {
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

        <button onClick={handleReset} disabled={loading} className={authSubmitClass}>
          {loading && <Loader2 className="w-4 h-4 animate-spin" />}
          {loading ? "Updating..." : "Update Password"}
        </button>
      </div>
    </AuthLayout>
  );
}
