"use client";

import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import {
  RefreshCcw,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Save,
  Info,
} from "lucide-react";
import {
  DEFAULT_RETRY_BILLING,
  MAX_AUTO_RETRIES_LIMIT,
  estimateRemixCredits,
  type RetryBillingMode,
  type RetryBillingSettings,
  type RemixEstimate,
} from "@/lib/remix/billingRules";

const MODE_LABELS: Record<RetryBillingMode, { title: string; detail: string }> = {
  reserve_refund: {
    title: "Reserve & refund",
    detail: "Reserve the worst case up front; each retry actually used costs a full attempt; unused retries are refunded.",
  },
  free: {
    title: "Retries free",
    detail: "Creators pay one attempt; automatic retries cost them nothing (Kaizora absorbs provider cost).",
  },
  per_attempt: {
    title: "Pay per retry",
    detail: "Each retry used costs a set percentage of one attempt; unused retries are refunded.",
  },
};

export default function RemixBillingPage() {
  const [token, setToken] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<RetryBillingSettings>(DEFAULT_RETRY_BILLING);
  const [draft, setDraft] = useState<RetryBillingSettings>(DEFAULT_RETRY_BILLING);
  const [baseCredits, setBaseCredits] = useState(0);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [isDefault, setIsDefault] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function load(t: string) {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/admin/remix-billing", {
        headers: { Authorization: `Bearer ${t}` },
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || "Failed to load");
      const s: RetryBillingSettings = {
        mode: data.settings.mode,
        maxRetries: data.settings.maxRetries,
        retryCostPercent: data.settings.retryCostPercent,
      };
      setSaved(s);
      setDraft(s);
      setUpdatedAt(data.settings.updatedAt ?? null);
      setIsDefault(!!data.settings.isDefault);
      setBaseCredits((data.example as RemixEstimate).baseCredits);
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : "Failed to load");
    }
    setLoading(false);
  }

  useEffect(() => {
    (async () => {
      const session = await supabase.auth.getSession();
      const t = session.data.session?.access_token || "";
      setToken(t);
      if (t) await load(t);
      else setLoading(false);
    })();
  }, []);

  const preview = useMemo(() => estimateRemixCredits(baseCredits, draft), [baseCredits, draft]);
  const dirty =
    draft.mode !== saved.mode ||
    draft.maxRetries !== saved.maxRetries ||
    draft.retryCostPercent !== saved.retryCostPercent;

  async function handleSave() {
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/admin/remix-billing", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(draft),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || "Failed to save");
      setSaved(draft);
      setIsDefault(false);
      setUpdatedAt(new Date().toISOString());
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 2500);
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : "Failed to save");
    }
    setSaving(false);
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-32">
        <Loader2 className="w-6 h-6 animate-spin text-gray-500" />
      </div>
    );
  }

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight flex items-center gap-2">
          <RefreshCcw className="w-5 h-5 text-white" />
          Remix Retry Billing
        </h1>
        <p className="text-xs text-gray-500 mt-1">
          When a remix fails its consistency check, Kaizora retries automatically. Choose who
          pays for those retries. Changes apply to blueprints created from now on.
        </p>
      </div>

      {/* Mode */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {(Object.keys(MODE_LABELS) as RetryBillingMode[]).map((mode) => (
          <button
            key={mode}
            type="button"
            onClick={() => setDraft((d) => ({ ...d, mode }))}
            aria-pressed={draft.mode === mode}
            className={`text-left border p-5 transition-colors ${
              draft.mode === mode
                ? "border-white/[0.08] bg-[#121214]"
                : "border-white/10 bg-white/[0.02] hover:border-white/25"
            }`}
          >
            <p className="text-sm text-white">{MODE_LABELS[mode].title}</p>
            <p className="text-[11px] text-gray-500 mt-1 leading-relaxed">{MODE_LABELS[mode].detail}</p>
          </button>
        ))}
      </div>

      {/* Limits */}
      <div className="border border-white/10 bg-[#121214] p-6 grid grid-cols-1 sm:grid-cols-2 gap-6 rounded-2xl">
        <label className="block">
          <span className="text-xs text-gray-400 uppercase tracking-wider mb-2 block">
            Max automatic retries per job
          </span>
          <input
            type="number"
            min={0}
            max={MAX_AUTO_RETRIES_LIMIT}
            step={1}
            value={draft.maxRetries}
            onChange={(e) => setDraft((d) => ({ ...d, maxRetries: Math.floor(Number(e.target.value)) }))}
            className="w-full bg-black border border-white/15 px-4 py-3 text-2xl font-light tabular-nums focus:outline-none focus:border-white/20 rounded-lg"
          />
          <span className="text-[11px] text-gray-400 mt-1 block">0 disables automatic retries (max {MAX_AUTO_RETRIES_LIMIT}).</span>
        </label>

        <label className={`block ${draft.mode === "per_attempt" ? "" : "opacity-40"}`}>
          <span className="text-xs text-gray-400 uppercase tracking-wider mb-2 block">
            Retry cost (% of one attempt)
          </span>
          <input
            type="number"
            min={0}
            max={100}
            step={5}
            disabled={draft.mode !== "per_attempt"}
            value={draft.retryCostPercent}
            onChange={(e) => setDraft((d) => ({ ...d, retryCostPercent: Math.floor(Number(e.target.value)) }))}
            className="w-full bg-black border border-white/15 px-4 py-3 text-2xl font-light tabular-nums focus:outline-none focus:border-white/20 disabled:cursor-not-allowed rounded-lg"
          />
          <span className="text-[11px] text-gray-400 mt-1 block">Only used by “Pay per retry”.</span>
        </label>
      </div>

      {/* Preview */}
      <div className="border border-white/10 bg-[#121214] p-6 rounded-2xl">
        <p className="text-xs text-gray-400 uppercase tracking-wider mb-3 flex items-center gap-2">
          <Info className="w-3.5 h-3.5" /> What a creator sees for one image remix ({baseCredits} credits)
        </p>
        <div className="grid grid-cols-3 gap-4 text-center">
          <div>
            <p className="text-3xl font-light tabular-nums">{preview.minimumCredits}</p>
            <p className="text-[11px] text-gray-500 uppercase tracking-wider mt-1">If first try passes</p>
          </div>
          <div>
            <p className="text-3xl font-light tabular-nums">{preview.retryCredits}</p>
            <p className="text-[11px] text-gray-500 uppercase tracking-wider mt-1">Per retry used</p>
          </div>
          <div>
            <p className="text-3xl font-light tabular-nums">{preview.reservedCredits}</p>
            <p className="text-[11px] text-gray-500 uppercase tracking-wider mt-1">Shown as “up to”</p>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <button
          onClick={handleSave}
          disabled={saving || !dirty}
          className="flex items-center gap-2 px-5 py-3 bg-rose-600 hover:bg-rose-500 disabled:bg-gray-800 disabled:text-gray-500 text-white text-sm transition-colors rounded-xl"
        >
          {saving ? (
            <><Loader2 className="w-4 h-4 animate-spin" /> Saving...</>
          ) : savedFlash ? (
            <><CheckCircle2 className="w-4 h-4" /> Saved</>
          ) : (
            <><Save className="w-4 h-4" /> Save</>
          )}
        </button>
        {isDefault && (
          <span className="text-[11px] px-2 py-0.5 border border-yellow-500/30 text-yellow-400 uppercase tracking-wider">
            defaults in use
          </span>
        )}
        {updatedAt && (
          <span className="text-[11px] text-gray-400">Last updated: {new Date(updatedAt).toLocaleString()}</span>
        )}
      </div>

      {errorMsg && (
        <p className="text-xs text-red-400 flex items-center gap-1">
          <AlertTriangle className="w-3 h-3" /> {errorMsg}
        </p>
      )}
    </div>
  );
}
