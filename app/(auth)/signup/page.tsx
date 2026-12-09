"use client";

import Link from "next/link";
import { trackEvent } from "@/lib/analytics/track";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { Loader2, ChevronDown, UserPlus, Gift } from "lucide-react";
import AuthLayout from "@/app/components/kaizora/AuthLayout";
import PasswordInput from "@/app/components/kaizora/PasswordInput";
import {
  AppleButton,
  AuthDivider,
  AuthError,
  GoogleButton,
  authInputClass,
  authLabelClass,
  authSubmitClass,
} from "@/app/components/kaizora/AuthBits";

function calcAgeFromDob(dob: string): number | null {
  if (!dob) return null;
  const birth = new Date(dob);
  if (isNaN(birth.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - birth.getFullYear();
  const m = today.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) age--;
  return age;
}

// Latest allowed DOB = 18 years ago today. Used to cap the date picker.
const MIN_AGE = 18;
const MAX_DOB = (() => {
  const d = new Date();
  d.setFullYear(d.getFullYear() - MIN_AGE);
  return d.toISOString().split("T")[0];
})();

export default function SignupPage() {
  const router = useRouter();
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    password: "",
    confirmPassword: "",
    date_of_birth: "",
    bio: "",
    twitter_url: "",
    linkedin_url: "",
    website_url: "",
  });
  const [agreedToTerms, setAgreedToTerms] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const [googleLoading, setGoogleLoading] = useState(false);
  const [appleLoading, setAppleLoading] = useState(false);
  const [showOptional, setShowOptional] = useState(false);
  const [welcomeCredits, setWelcomeCredits] = useState<number | null>(null);
  const [welcomeExpiryDays, setWelcomeExpiryDays] = useState<number | null>(null);

  React.useEffect(() => {
    const checkUser = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (session) { router.push("/"); router.refresh(); }
    };
    checkUser();
  }, []);

  // Advertise the signup grant, when there is one to advertise.
  React.useEffect(() => {
    let active = true;
    fetch("/api/credits/welcome")
      .then((res) => res.json())
      .then((data) => {
        if (active && data?.enabled) {
          setWelcomeCredits(data.credits);
          setWelcomeExpiryDays(data.expiryDays ?? null);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleChange = (field: keyof typeof formData, value: string) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
    setError("");
  };

  const validateForm = () => {
    if (!formData.name.trim()) { setError("Name is required"); return false; }
    if (!formData.email.trim()) { setError("Email is required"); return false; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email)) { setError("Please enter a valid email"); return false; }
    if (formData.password.length < 6) { setError("Password must be at least 6 characters"); return false; }
    if (formData.password !== formData.confirmPassword) { setError("Passwords do not match"); return false; }
    if (!formData.date_of_birth) { setError("Date of birth is required"); return false; }
    const age = calcAgeFromDob(formData.date_of_birth);
    if (age === null) { setError("Please enter a valid date of birth"); return false; }
    if (age < MIN_AGE) { setError(`You must be at least ${MIN_AGE} years old to create an account`); return false; }
    if (!agreedToTerms) { setError("You must agree to the Terms & Conditions to continue"); return false; }
    return true;
  };

  const handleSignup = async () => {
    if (!validateForm()) return;
    setIsLoading(true);
    setError("");

    try {
      const { data, error: signUpError } = await supabase.auth.signUp({
        email: formData.email,
        password: formData.password,
        options: {
          data: {
            full_name: formData.name,
            date_of_birth: formData.date_of_birth,
            bio: formData.bio || null,
            twitter_url: formData.twitter_url || null,
            linkedin_url: formData.linkedin_url || null,
            website_url: formData.website_url || null,
          },
          // Back through /callback, which makes the profile (lib/profileRules.ts).
          emailRedirectTo: `${window.location.origin}/callback`,
        },
      });

      if (signUpError) { setError(signUpError.message); setIsLoading(false); return; }
      if (!data.user) { setError("Signup failed. Please try again."); setIsLoading(false); return; }
      if (data.user.identities && data.user.identities.length === 0) {
        setError("This email is already registered. Please sign in instead.");
        setIsLoading(false);
        return;
      }

      trackEvent("signup", "email");
      router.push("/login?registered=true");
    } catch (err: any) {
      setError(err.message || "An error occurred. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleKeyPress = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") handleSignup();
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

  const dobAge = calcAgeFromDob(formData.date_of_birth);

  return (
    <AuthLayout
      icon={UserPlus}
      title="Create Your Account"
      subtitle="Join the agentic marketplace for AI content"
      footer={
        <>
          Already have an account?{" "}
          <Link href="/login" className="text-[#ff3344] font-medium hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      {error && <AuthError>{error}</AuthError>}

      {welcomeCredits !== null && (
        <div className="mb-5 flex items-center gap-2.5 rounded-xl border border-emerald-400/25 bg-emerald-400/10 px-4 py-3">
          <Gift className="w-4 h-4 text-emerald-400 flex-shrink-0" />
          <p className="text-sm text-emerald-200">
            <span className="font-semibold">
              {welcomeCredits.toLocaleString()} free credits
            </span>{" "}
            land in your account as soon as you sign up
            {welcomeExpiryDays ? ` — use them within ${welcomeExpiryDays} days` : ""}.
          </p>
        </div>
      )}

      <div className="space-y-3">
        <GoogleButton onClick={handleGoogleLogin} loading={googleLoading} disabled={isLoading} />
        <AppleButton onClick={handleAppleLogin} loading={appleLoading} disabled={isLoading} />
      </div>

      <AuthDivider />

      <div className="space-y-4">
        {/* Name */}
        <div>
          <label htmlFor="name" className={authLabelClass}>
            Full Name
          </label>
          <input
            id="name"
            type="text"
            value={formData.name}
            onChange={(e) => handleChange("name", e.target.value)}
            onKeyPress={handleKeyPress}
            className={authInputClass}
            placeholder="John Doe"
            disabled={isLoading}
          />
        </div>

        {/* Email */}
        <div>
          <label htmlFor="email" className={authLabelClass}>
            Email
          </label>
          <input
            id="email"
            type="email"
            value={formData.email}
            onChange={(e) => handleChange("email", e.target.value)}
            onKeyPress={handleKeyPress}
            className={authInputClass}
            placeholder="you@example.com"
            disabled={isLoading}
          />
        </div>

        {/* Password */}
        <div>
          <label htmlFor="password" className={authLabelClass}>
            Password
          </label>
          <PasswordInput
            id="password"
            autoComplete="new-password"
            value={formData.password}
            onChange={(e) => handleChange("password", e.target.value)}
            placeholder="••••••••"
          />
        </div>

        {/* Confirm password */}
        <div>
          <label htmlFor="confirmPassword" className={authLabelClass}>
            Confirm Password
          </label>
          <PasswordInput
            id="confirmPassword"
            autoComplete="new-password"
            value={formData.confirmPassword}
            onChange={(e) => handleChange("confirmPassword", e.target.value)}
            placeholder="••••••••"
          />
        </div>

        {/* Date of Birth */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <label htmlFor="dob" className={`${authLabelClass} mb-0`}>
              Date of Birth
            </label>
            {dobAge !== null && (
              <span className="text-[11px] text-zinc-500">
                Age: <span className="text-white">{dobAge}</span>
              </span>
            )}
          </div>
          <input
            id="dob"
            type="date"
            value={formData.date_of_birth}
            onChange={(e) => handleChange("date_of_birth", e.target.value)}
            max={MAX_DOB}
            className={`${authInputClass} [color-scheme:dark]`}
            disabled={isLoading}
          />
          <p className="mt-1.5 text-[11px] text-zinc-600">
            Must be 18 or older · Cannot be changed after signup
          </p>
        </div>

        {/* Optional fields toggle */}
        <button
          type="button"
          onClick={() => setShowOptional((v) => !v)}
          className="w-full flex items-center justify-between py-2 text-[11px] uppercase tracking-[0.2em] text-zinc-500 hover:text-zinc-300 transition-colors duration-200 border-t border-white/5 pt-3"
        >
          <span>Optional — bio &amp; social links</span>
          <ChevronDown
            className={`w-3.5 h-3.5 transition-transform duration-300 ${showOptional ? "rotate-180" : ""}`}
          />
        </button>

        {showOptional && (
          <div className="space-y-4 pt-1">
            <div>
              <label htmlFor="bio" className={authLabelClass}>
                Bio
              </label>
              <textarea
                id="bio"
                value={formData.bio}
                onChange={(e) => setFormData((p) => ({ ...p, bio: e.target.value }))}
                rows={3}
                className={`${authInputClass} h-auto py-2.5 resize-none`}
                placeholder="Tell people a bit about yourself..."
                disabled={isLoading}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="twitter" className={authLabelClass}>
                  X / Twitter
                </label>
                <input
                  id="twitter"
                  type="url"
                  value={formData.twitter_url}
                  onChange={(e) => setFormData((p) => ({ ...p, twitter_url: e.target.value }))}
                  className={authInputClass}
                  placeholder="https://x.com/..."
                  disabled={isLoading}
                />
              </div>
              <div>
                <label htmlFor="linkedin" className={authLabelClass}>
                  LinkedIn
                </label>
                <input
                  id="linkedin"
                  type="url"
                  value={formData.linkedin_url}
                  onChange={(e) => setFormData((p) => ({ ...p, linkedin_url: e.target.value }))}
                  className={authInputClass}
                  placeholder="https://linkedin.com/..."
                  disabled={isLoading}
                />
              </div>
            </div>

            <div>
              <label htmlFor="website" className={authLabelClass}>
                Website
              </label>
              <input
                id="website"
                type="url"
                value={formData.website_url}
                onChange={(e) => setFormData((p) => ({ ...p, website_url: e.target.value }))}
                className={authInputClass}
                placeholder="https://yourwebsite.com"
                disabled={isLoading}
              />
            </div>
          </div>
        )}

        {/* Terms */}
        <div className="flex items-start gap-3 pt-1">
          <button
            type="button"
            onClick={() => setAgreedToTerms(!agreedToTerms)}
            disabled={isLoading}
            className={`mt-0.5 w-4 h-4 shrink-0 rounded border transition-colors duration-200 flex items-center justify-center cursor-pointer ${
              agreedToTerms
                ? "bg-[#121214] border-white/[0.08]"
                : "bg-transparent border-white/20 hover:border-white/40"
            }`}
          >
            {agreedToTerms && (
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
          </button>
          <p className="text-xs text-zinc-400 leading-relaxed">
            I agree to the{" "}
            <Link href="/terms" target="_blank" className="text-[#ff3344] hover:underline">
              Terms &amp; Conditions
            </Link>{" "}
            and{" "}
            <Link href="/privacy" target="_blank" className="text-[#ff3344] hover:underline">
              Privacy Policy
            </Link>
          </p>
        </div>

        <button onClick={handleSignup} disabled={isLoading} className={authSubmitClass}>
          {isLoading && <Loader2 className="w-4 h-4 animate-spin" />}
          {isLoading ? "Creating Account..." : "Sign Up"}
        </button>
      </div>
    </AuthLayout>
  );
}
