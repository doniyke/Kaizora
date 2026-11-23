"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { CREDIT_COST_FALLBACKS } from "@/lib/creditPricing";
import {
  Gift,
  Users,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Save,
  Info,
} from "lucide-react";

export default function WelcomeCreditsPage() {
  const [token, setToken] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [currentCredits, setCurrentCredits] = useState<number>(50);
  const [inputCredits, setInputCredits] = useState<string>("50");
  const [currentDays, setCurrentDays] = useState<number>(14);
  const [inputDays, setInputDays] = useState<string>("14");
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [isDefault, setIsDefault] = useState(false);
  const [grantedCount, setGrantedCount] = useState(0);
  const [grantedCredits, setGrantedCredits] = useState(0);
  const [dbError, setDbError] = useState<string | null>(null);
  const [savedFlash, setSavedFlash] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function load(t: string) {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/welcome-credits", {
        headers: { Authorization: `Bearer ${t}` },
      });
      const data = await res.json();
      setCurrentCredits(data.welcome_credits ?? 50);
      setInputCredits(String(data.welcome_credits ?? 50));
      setCurrentDays(data.expiry_days ?? 14);
      setInputDays(String(data.expiry_days ?? 14));
      setUpdatedAt(data.updated_at || null);
      setIsDefault(!!data.is_default);
      setGrantedCount(data.granted_count ?? 0);
      setGrantedCredits(data.granted_credits ?? 0);
      setDbError(data.db_error || null);
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : "Failed to load setting");
    }
    setLoading(false);
  }

  useEffect(() => {
    async function init() {
      const session = await supabase.auth.getSession();
      const t = session.data.session?.access_token || "";
      setToken(t);
      if (t) await load(t);
      else setLoading(false);
    }
    init();
  }, []);

  async function handleSave() {
    const num = Math.floor(Number(inputCredits));
    if (!Number.isFinite(num) || num < 0) {
      setErrorMsg("Enter a whole number of credits (0 or more)");
      return;
    }
    const days = Math.floor(Number(inputDays));
    if (!Number.isFinite(days) || days < 1) {
      setErrorMsg("The expiry window must be at least 1 day");
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/admin/welcome-credits", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ welcome_credits: num, expiry_days: days }),
      });
      const data = await res.json();
      if (data.success) {
        setCurrentCredits(num);
        setCurrentDays(days);
        setUpdatedAt(new Date().toISOString());
        setIsDefault(false);
        setDbError(null);
        setSavedFlash(true);
        setTimeout(() => setSavedFlash(false), 2500);
      } else {
        setErrorMsg(data.error || "Failed to save");
        if (data.details) setDbError(data.details);
      }
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : "Failed to save");
    }
    setSaving(false);
  }

  // What the pending amount actually buys, using the standard action costs.
  const pending = Math.max(0, Math.floor(Number(inputCredits)) || 0);
  const examples = [
    { label: "Decision Layer · text", cost: CREDIT_COST_FALLBACKS.decision_layer_text },
    { label: "Decision Layer · image", cost: CREDIT_COST_FALLBACKS.decision_layer_image },
    { label: "Remix · image", cost: CREDIT_COST_FALLBACKS.remix_image },
    { label: "Remix · video (5s)", cost: CREDIT_COST_FALLBACKS.remix_video_5s },
  ];

  if (loading) {
    return (
      <div className="flex items-center justify-center py-32">
        <Loader2 className="w-6 h-6 animate-spin text-gray-500" />
      </div>
    );
  }

  return (
    <div className="max-w-4xl space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight flex items-center gap-2">
          <Gift className="w-5 h-5 text-white" />
          Welcome Credits
        </h1>
        <p className="text-xs text-gray-500 mt-1">
          Credits every new account is given the moment it signs up. Applies to
          email, Google and Apple signups alike.
        </p>
      </div>

      {/* DB error banner */}
      {dbError && (
        <div className="p-4 border border-yellow-500/20 bg-yellow-500/5 flex items-start gap-3 rounded-2xl">
          <AlertTriangle className="w-4 h-4 text-yellow-400 mt-0.5 flex-shrink-0" />
          <div className="text-xs space-y-2">
            <p className="text-yellow-300">
              Setting persistence is unavailable. New signups are getting the
              default {currentCredits} credits.
            </p>
            <p className="text-gray-500 font-mono leading-relaxed bg-black/40 p-2 border border-white/5">
              {dbError}
            </p>
            <p className="text-gray-500">
              Run{" "}
              <span className="text-emerald-300 font-mono">
                supabase/migrations/20260914_signup_welcome_credits.sql
              </span>{" "}
              in Supabase to enable persistence and the signup trigger.
            </p>
          </div>
        </div>
      )}

      {/* Current amount */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="border border-white/10 bg-[#121214] p-6 sm:col-span-1 rounded-2xl">
          <div className="flex items-baseline gap-2 mb-1">
            <span className="text-5xl font-light text-white tabular-nums">
              {currentCredits}
            </span>
            {isDefault && (
              <span className="text-[11px] px-2 py-0.5 border border-yellow-500/30 text-yellow-400 uppercase tracking-wider">
                default
              </span>
            )}
          </div>
          <p className="text-xs text-gray-500">
            Credits per new signup · expire after {currentDays} days
          </p>
          {updatedAt && (
            <p className="text-[11px] text-gray-400 mt-2">
              Last updated: {new Date(updatedAt).toLocaleString()}
            </p>
          )}
        </div>

        <div className="border border-white/10 bg-[#121214] p-6 rounded-2xl">
          <div className="flex items-center gap-2 mb-2">
            <Users className="w-4 h-4 text-emerald-400" />
            <p className="text-[11px] text-gray-500 uppercase tracking-wider">
              Accounts granted
            </p>
          </div>
          <p className="text-3xl font-light tabular-nums">
            {grantedCount.toLocaleString()}
          </p>
        </div>

        <div className="border border-white/10 bg-[#121214] p-6 rounded-2xl">
          <div className="flex items-center gap-2 mb-2">
            <Gift className="w-4 h-4 text-emerald-400" />
            <p className="text-[11px] text-gray-500 uppercase tracking-wider">
              Credits given away
            </p>
          </div>
          <p className="text-3xl font-light tabular-nums">
            {grantedCredits.toLocaleString()}
          </p>
        </div>
      </div>

      {/* Edit */}
      <div className="border border-white/10 bg-[#121214] p-6 space-y-4 rounded-2xl">
        <div>
          <label className="text-xs text-gray-400 uppercase tracking-wider mb-2 block">
            Adjust Welcome Credits
          </label>
          <div className="flex items-center gap-3">
            <input
              type="number"
              min="0"
              step="10"
              value={inputCredits}
              onChange={(e) => setInputCredits(e.target.value)}
              className="w-full max-w-xs bg-black border border-white/15 px-4 py-3 text-2xl font-light tabular-nums focus:outline-none focus:border-white/20 rounded-lg"
            />
            <button
              onClick={handleSave}
              disabled={
                saving ||
                (Math.floor(Number(inputCredits)) === currentCredits &&
                  Math.floor(Number(inputDays)) === currentDays)
              }
              className="flex items-center gap-2 px-5 py-3 bg-rose-600 hover:bg-rose-500 disabled:bg-gray-800 disabled:text-gray-500 text-white text-sm transition-colors rounded-xl"
            >
              {saving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Saving...
                </>
              ) : savedFlash ? (
                <>
                  <CheckCircle2 className="w-4 h-4" /> Saved
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" /> Save
                </>
              )}
            </button>
          </div>
          {errorMsg && (
            <p className="text-xs text-red-400 mt-2 flex items-center gap-1">
              <AlertTriangle className="w-3 h-3" /> {errorMsg}
            </p>
          )}
        </div>

        <div>
          <label className="text-xs text-gray-400 uppercase tracking-wider mb-2 block">
            Expires After
          </label>
          <div className="flex items-center gap-3">
            <div className="relative w-full max-w-xs">
              <input
                type="number"
                min="1"
                step="1"
                value={inputDays}
                onChange={(e) => setInputDays(e.target.value)}
                className="w-full bg-black border border-white/15 px-4 py-3 pr-16 text-2xl font-light tabular-nums focus:outline-none focus:border-white/20 rounded-lg"
              />
              <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs text-gray-500 uppercase tracking-wider">
                days
              </span>
            </div>
          </div>
          <p className="text-[11px] text-gray-500 mt-2">
            Counted from signup. Unspent welcome credits are gone at the
            deadline; purchased and subscription credits are untouched.
          </p>
        </div>

        {/* Presets */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-gray-400 uppercase tracking-wider">
            Presets:
          </span>
          {[0, 25, 50, 100, 200].map((p) => (
            <button
              key={p}
              onClick={() => setInputCredits(String(p))}
              className={`text-xs px-2.5 py-1 border transition-colors ${
                Math.floor(Number(inputCredits)) === p
                  ? "border-red-500/50 bg-red-500/10 text-red-300"
                  : "border-white/10 text-gray-400 hover:border-white/25 hover:text-white"
              }`}
            >
              {p === 0 ? "Off" : p}
            </button>
          ))}
        </div>

        {pending === 0 && (
          <p className="text-xs text-yellow-400 flex items-center gap-1.5">
            <AlertTriangle className="w-3 h-3" />
            Setting this to 0 turns welcome credits off. Accounts already
            granted keep what they were given.
          </p>
        )}
      </div>

      {/* What it buys */}
      <div className="border border-white/10 bg-[#121214] p-6 rounded-2xl">
        <p className="text-xs text-gray-400 uppercase tracking-wider mb-4">
          What {pending.toLocaleString()} credits buys a new user
        </p>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          {examples.map((e) => (
            <div key={e.label}>
              <p className="text-2xl font-light tabular-nums">
                {Math.floor(pending / e.cost)}
              </p>
              <p className="text-[11px] text-gray-500 leading-snug mt-1">
                {e.label}
              </p>
              <p className="text-[11px] text-gray-400">{e.cost} credits each</p>
            </div>
          ))}
        </div>
      </div>

      {/* How it works */}
      <div className="border border-white/10 bg-[#121214] p-6 rounded-2xl">
        <div className="flex items-center gap-2 mb-3">
          <Info className="w-4 h-4 text-sky-400" />
          <p className="text-xs text-gray-400 uppercase tracking-wider">
            How it works
          </p>
        </div>
        <ul className="text-xs text-gray-500 space-y-2 leading-relaxed list-disc pl-4">
          <li>
            A database trigger grants the credits as the account row is created,
            so it covers every signup route.
          </li>
          <li>
            Each account can only be granted once, ever — enforced by a unique
            index, not by application code.
          </li>
          <li>
            The credits land in the purchased bucket, so subscribing later does
            not wipe them, and they do not expire.
          </li>
          <li>
            They are logged as a{" "}
            <span className="text-gray-400 font-mono">signup_bonus</span> bonus
            transaction and excluded from purchase revenue totals.
          </li>
          <li>
            Unspent welcome credits expire {currentDays} days after signup, and
            are spent before subscription or purchased credits so a user burns
            the free ones first.
          </li>
          <li>
            Expiry is enforced when a balance is read, so it holds whether or
            not the nightly sweep has run.
          </li>
          <li>
            Changing either value only affects signups from that point on.
          </li>
        </ul>
      </div>
    </div>
  );
}
